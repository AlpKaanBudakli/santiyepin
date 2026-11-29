-- ŞantiyePin göç 005: kapanış fotoğrafları + taşerona hesapsız link
-- 003 ve 004'ten SONRA çalıştırılmalı. Tekrar çalıştırmak zararsızdır.

-- 1) Pim: kapanış fotoğrafları, taşeronun "yaptım" bildirimi
alter table public.pins add column if not exists close_photo_ids text[] not null default '{}';
alter table public.pins add column if not exists sub_done_at timestamptz;
alter table public.pins add column if not exists sub_note text;

-- 2) Paylaşım linkleri (bir proje + bir taşeron)
create table if not exists public.share_links (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  token       text not null unique check (length(token) >= 24),
  project_id  uuid not null references public.units (id) on delete cascade,
  sub_id      uuid not null references public.subcontractors (id) on delete cascade,
  allow_done  boolean not null default true,
  expires_at  timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.share_links enable row level security;
drop policy if exists share_links_owner on public.share_links;
create policy share_links_owner on public.share_links for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
grant select, insert, update, delete on public.share_links to authenticated;

-- 3) Yardımcılar
create or replace function public.unit_root(p uuid)
returns uuid language sql stable security definer set search_path = public as $$
  with recursive up(id, parent_id, depth) as (
    select id, parent_id, 0 from public.units where id = p
    union all
    select u.id, u.parent_id, up.depth + 1 from public.units u join up on u.id = up.parent_id where up.depth < 60
  )
  select id from up where parent_id is null limit 1;
$$;

create or replace function public.unit_path(p uuid)
returns text language sql stable security definer set search_path = public as $$
  with recursive up(id, parent_id, name, depth) as (
    select id, parent_id, name, 0 from public.units where id = p
    union all
    select u.id, u.parent_id, u.name, up.depth + 1 from public.units u join up on u.id = up.parent_id where up.depth < 60
  )
  select string_agg(name, ' › ' order by depth desc) from up where parent_id is not null;
$$;

-- Geçerli link (iptal edilmemiş, süresi dolmamış)
create or replace function public.link_active(p_token text)
returns public.share_links language sql stable security definer set search_path = public as $$
  select * from public.share_links
   where token = p_token and revoked_at is null and (expires_at is null or expires_at > now())
   limit 1;
$$;
revoke all on function public.link_active(text) from public, anon, authenticated;

-- Link kapsamındaki pim mi?
create or replace function public.link_pin_ok(l public.share_links, p_pin uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.pins p join public.sheets s on s.id = p.sheet_id
     where p.id = p_pin and p.owner_id = l.owner_id and p.subcontractor_id = l.sub_id
       and p.deleted_at is null and s.deleted_at is null and s.is_current
       and public.unit_root(s.unit_id) = l.project_id
  );
$$;
revoke all on function public.link_pin_ok(public.share_links, uuid) from public, anon, authenticated;

-- 4) Taşeronun gördüğü veri (sadece kendi eksikleri)
create or replace function public.link_get(p_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare l public.share_links;
begin
  l := public.link_active(p_token);
  if l.id is null then return null; end if;
  return json_build_object(
    'owner_id', l.owner_id,
    'allow_done', l.allow_done,
    'project', (select name from public.units where id = l.project_id),
    'sub', (select name from public.subcontractors where id = l.sub_id),
    'pins', coalesce((
      select json_agg(row_to_json(r) order by r.unit_path, r.code, r.pin_no) from (
        select p.id, p.pin_no, p.x, p.y, p.status, p.title, p.note, p.due_date, p.photo_ids, p.close_photo_ids,
               p.sub_done_at, p.sub_note, p.closed_at, s.id as sheet_id, s.code, s.revision,
               s.page_width, s.page_height, coalesce(public.unit_path(s.unit_id), '') as unit_path,
               (select name from public.units where id = s.unit_id) as unit_name
          from public.pins p join public.sheets s on s.id = p.sheet_id
         where p.owner_id = l.owner_id and p.subcontractor_id = l.sub_id
           and p.deleted_at is null and s.deleted_at is null and s.is_current
           and public.unit_root(s.unit_id) = l.project_id
           and (p.status <> 'yesil' or p.closed_at > now() - interval '14 days')
      ) r), '[]'::json)
  );
end;
$$;
grant execute on function public.link_get(text) to anon, authenticated;

-- 5) Taşeron "Yaptım" der (isteğe bağlı not ve fotoğraf). Eksik kapanmaz; sahibinin onayını bekler.
create or replace function public.link_done(p_token text, p_pin uuid, p_note text, p_photos text[])
returns boolean language plpgsql security definer set search_path = public as $$
declare l public.share_links; ph text;
begin
  l := public.link_active(p_token);
  if l.id is null or not l.allow_done then return false; end if;
  if not public.link_pin_ok(l, p_pin) then return false; end if;
  foreach ph in array coalesce(p_photos, '{}') loop
    if ph not like 'lnk-' || p_token || '-%' then return false; end if;
  end loop;
  update public.pins
     set sub_done_at = now(),
         sub_note = nullif(trim(coalesce(p_note, '')), ''),
         close_photo_ids = close_photo_ids || coalesce(p_photos, '{}')
   where id = p_pin;
  return true;
end;
$$;
grant execute on function public.link_done(text, uuid, text, text[]) to anon, authenticated;

-- 6) Dosyalar: link sahibi taşeron, kendi eksiklerinin pafta ve fotoğraflarını okuyabilir,
--    sadece "lnk-<anahtar>-..." adlı fotoğraf yükleyebilir.
create or replace function public.link_can_read(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when p_bucket = 'sheets' then exists (
      select 1 from public.share_links l
        join public.pins p on p.owner_id = l.owner_id and p.subcontractor_id = l.sub_id and p.deleted_at is null
        join public.sheets s on s.id = p.sheet_id and s.is_current and s.deleted_at is null
       where l.revoked_at is null and (l.expires_at is null or l.expires_at > now())
         and l.owner_id::text = split_part(p_name, '/', 1)
         and s.id::text = regexp_replace(split_part(p_name, '/', 2), '\.pdf$', '')
         and public.unit_root(s.unit_id) = l.project_id)
    when p_bucket = 'photos' then exists (
      select 1 from public.share_links l
        join public.pins p on p.owner_id = l.owner_id and p.subcontractor_id = l.sub_id and p.deleted_at is null
       where l.revoked_at is null and (l.expires_at is null or l.expires_at > now())
         and l.owner_id::text = split_part(p_name, '/', 1)
         and regexp_replace(split_part(p_name, '/', 2), '\.jpg$', '') = any (p.photo_ids || p.close_photo_ids))
    else false end;
$$;

create or replace function public.link_can_upload(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_bucket = 'photos' and exists (
    select 1 from public.share_links l
     where l.revoked_at is null and (l.expires_at is null or l.expires_at > now()) and l.allow_done
       and l.owner_id::text = split_part(p_name, '/', 1)
       and split_part(p_name, '/', 2) like 'lnk-' || l.token || '-%.jpg');
$$;
grant execute on function public.link_can_read(text, text) to anon, authenticated;
grant execute on function public.link_can_upload(text, text) to anon, authenticated;

drop policy if exists link_files_read on storage.objects;
create policy link_files_read on storage.objects for select to anon using (public.link_can_read(bucket_id, name));
drop policy if exists link_files_upload on storage.objects;
create policy link_files_upload on storage.objects for insert to anon with check (public.link_can_upload(bucket_id, name));
