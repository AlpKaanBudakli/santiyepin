-- ============================================================================
-- ŞantiyePin — Supabase veri tabanı şeması (v2, çevrimdışı senkron uyumlu)
--
-- NASIL ÇALIŞTIRILIR:
--   Supabase panelinde sol menüden "SQL Editor" -> "New query" -> bu dosyanın
--   tamamını yapıştır -> "Run". Hata çıkarsa hata mesajını bana gönder.
--
-- TASARIM ÖZETİ:
--   * units            : Parsel / Blok / Kat / Aks / Zon... tek tablo, kendine referanslı
--   * sheets           : Pafta (PDF) kayıtları, revizyonlu
--   * pins             : Paftadaki pimler. x,y = sayfanın 0-1 oranı (zoom'dan bağımsız)
--   * subcontractors   : Taşeron listesi
--   * unit_checks      : Kat bazlı test / teslimat kontrol maddeleri
--   * logs             : Dinamik loglar (klasörlü; yüzde, sayı, evet/hayır, metin)
--   * access_grants    : Salt okunur erişim izinleri
--   * Her tabloda updated_at ve deleted_at var (offline senkron için).
--     Silme "soft delete" ile yapılır: deleted_at doldurulur, uygulama gizler.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 0) Yardımcı: updated_at otomatik güncelleme
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;


-- ---------------------------------------------------------------------------
-- 1) Profiller (kullanıcı adı = @kullaniciadi araması için)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null,
  full_name   text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index profiles_username_key on public.profiles (lower(username));


-- ---------------------------------------------------------------------------
-- 2) Erişim izinleri (salt okunur izleyici mantığı)
-- ---------------------------------------------------------------------------
create table public.access_grants (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles (id) on delete cascade,
  requester_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  status        text not null default 'bekliyor'
                check (status in ('bekliyor', 'onaylandi', 'reddedildi')),
  created_at    timestamptz not null default now(),
  decided_at    timestamptz,
  unique (owner_id, requester_id),
  check (owner_id <> requester_id)
);

-- Giriş yapan kullanıcı, verilen sahibin verilerini görebilir mi?
create or replace function public.has_view_access(target_owner uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.access_grants g
    where g.owner_id = target_owner
      and g.requester_id = auth.uid()
      and g.status = 'onaylandi'
  );
$$;


-- ---------------------------------------------------------------------------
-- 3) Birimler: Parsel -> Blok -> Kat -> (Aks, Zon, Daire...)
--    unit_type serbest metindir; yeni kırılım = yeni satır, sütun eklenmez.
-- ---------------------------------------------------------------------------
create table public.units (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  parent_id   uuid references public.units (id) on delete cascade,
  unit_type   text not null default 'kat',
  name        text not null,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create index units_owner_idx  on public.units (owner_id);
create index units_parent_idx on public.units (parent_id);


-- ---------------------------------------------------------------------------
-- 4) Taşeronlar
-- ---------------------------------------------------------------------------
create table public.subcontractors (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name        text not null,
  trade       text,          -- branş: mekanik, elektrik, alçı...
  phone       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create index subcontractors_owner_idx on public.subcontractors (owner_id);


-- ---------------------------------------------------------------------------
-- 5) Paftalar (PDF) — revizyonlu
--    Aynı birim + aynı pafta kodu ile yeni dosya yüklenince revizyon otomatik
--    artar, eskisi is_current=false olur. Eski pimler eski revizyonda kalır.
-- ---------------------------------------------------------------------------
create table public.sheets (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  unit_id          uuid not null references public.units (id) on delete cascade,
  code             text not null,            -- pafta kodu, örn. A-101
  title            text,
  revision         int not null default 1,
  is_current       boolean not null default true,
  file_path        text,                     -- Storage yolu: <owner_id>/<sheet_id>.pdf
  render_ms        int,
  page_width       numeric,                  -- PDF sayfa genişliği (pt)
  page_height      numeric,                  -- PDF sayfa yüksekliği (pt)
  file_size_bytes  bigint,
  uploaded_by      uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz
);
create index sheets_owner_idx on public.sheets (owner_id);
create index sheets_unit_idx  on public.sheets (unit_id);
-- Revizyon numarası ve güncel pafta uygulamada belirlenir (çevrimdışı çalışabilsin diye).


-- ---------------------------------------------------------------------------
-- 6) Pimler (kusurlar)
--    x, y: PDF sayfasının genişlik/yükseklik oranı (0 = sol/üst, 1 = sağ/alt).
--    Zoom, ekran dönmesi veya cihaz değişse de pim plandaki yerinde kalır.
--    pin_no istemci tarafında verilir (offline çalışabilsin diye).
-- ---------------------------------------------------------------------------
create table public.pins (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  sheet_id           uuid not null references public.sheets (id) on delete cascade,
  pin_no             int not null,
  x                  numeric not null check (x >= 0 and x <= 1),
  y                  numeric not null check (y >= 0 and y <= 1),
  status             text not null default 'kirmizi'
                     check (status in ('kirmizi', 'sari', 'yesil')),
  title              text,
  note               text,
  subcontractor_id   uuid references public.subcontractors (id) on delete set null,
  photo_ids          text[] not null default '{}',   -- Storage: photos/<owner_id>/<photo_id>.jpg
  due_date           date,                           -- termin
  closed_at          timestamptz,                    -- 'yesil' olduğu an
  created_by         uuid default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz
);
create index pins_owner_idx on public.pins (owner_id);
create index pins_sheet_idx on public.pins (sheet_id);
create index pins_sub_idx   on public.pins (subcontractor_id);


-- ---------------------------------------------------------------------------
-- 7) Kontrol listesi şablonu (kullanıcıya özel) + kat başına kontrol maddeleri
-- ---------------------------------------------------------------------------
create table public.check_template_items (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title           text not null,
  requires_photo  boolean not null default false,
  sort_order      int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz
);
create index check_template_items_owner_idx on public.check_template_items (owner_id);

create table public.unit_checks (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  unit_id         uuid not null references public.units (id) on delete cascade,
  title           text not null,
  status          text not null default 'beklemede'
                  check (status in ('beklemede', 'devam', 'onaylandi')),
  approved_date   date,
  approver_note   text,
  requires_photo  boolean not null default false,
  photo_paths     text[] not null default '{}',
  sort_order      int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz
);
create index unit_checks_owner_idx on public.unit_checks (owner_id);
create index unit_checks_unit_idx  on public.unit_checks (unit_id);

-- Test maddeleri uygulamada oluşturulur (şablondan), sunucu tetikleyicisi yok.


-- ---------------------------------------------------------------------------
-- 8) Dinamik loglar (klasörlü). unit_id boşsa kayıt "bağımsız"dır.
--    folder serbest metindir: Mekanik, İSG, Kalite, Karışık, Yangın Testi...
-- ---------------------------------------------------------------------------
create table public.logs (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  unit_id        uuid references public.units (id) on delete set null,
  folder         text not null default 'Karışık',
  title          text not null,
  answer_type    text not null default 'yuzde'
                 check (answer_type in ('yuzde', 'sayi', 'evet_hayir', 'metin')),
  value_numeric  numeric,
  value_text     text,
  logged_on      date not null default current_date,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz,
  check (answer_type <> 'yuzde'
         or value_numeric is null
         or (value_numeric >= 0 and value_numeric <= 100))
);
create index logs_owner_idx  on public.logs (owner_id);
create index logs_unit_idx   on public.logs (unit_id);
create index logs_folder_idx on public.logs (unit_id, folder);


-- ---------------------------------------------------------------------------
-- 9) Yeni kullanıcı kaydolunca: profil
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  uname text;
begin
  uname := coalesce(
    nullif(trim(both '@' from lower(new.raw_user_meta_data ->> 'username')), ''),
    'user_' || substr(new.id::text, 1, 8)
  );

  insert into public.profiles (id, username, full_name)
  values (new.id, uname, new.raw_user_meta_data ->> 'full_name');

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- ---------------------------------------------------------------------------
-- 10) Kullanıcı adı ile arama (@kullaniciadi). Sadece TAM eşleşme döner,
--     böylece kullanıcı listesi taranamaz.
-- ---------------------------------------------------------------------------
create or replace function public.find_user(p_username text)
returns table (id uuid, username text, full_name text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.username, p.full_name
    from public.profiles p
   where lower(p.username) = lower(trim(both '@' from trim(p_username)))
     and p.id <> auth.uid()
   limit 1;
$$;

revoke all on function public.find_user(text) from public, anon;
grant execute on function public.find_user(text) to authenticated;


-- ---------------------------------------------------------------------------
-- 10b) Kullanıcı ayarları (tür listesi, şablonlar vb.)
-- ---------------------------------------------------------------------------
create table public.user_settings (
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  key         text not null,
  value       jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  primary key (owner_id, key)
);


-- ---------------------------------------------------------------------------
-- 11) updated_at tetikleyicileri
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'units', 'subcontractors', 'sheets', 'pins',
    'check_template_items', 'unit_checks', 'logs'
  ] loop
    execute format(
      'create trigger %I before update on public.%I
         for each row execute function public.set_updated_at()',
      t || '_set_updated_at', t);
  end loop;
end;
$$;


-- ---------------------------------------------------------------------------
-- 12) GÜVENLİK (RLS)
--     Sahibi: her şeyi yapar.
--     Onaylı izleyici: sadece OKUR. Ekleme, düzenleme, silme yapamaz.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'units', 'subcontractors', 'sheets', 'pins',
    'check_template_items', 'unit_checks', 'logs', 'user_settings'
  ] loop
    execute format('alter table public.%I enable row level security', t);

    execute format(
      'create policy %I on public.%I for select to authenticated
         using (owner_id = (select auth.uid()) or public.has_view_access(owner_id))',
      t || '_select', t);

    execute format(
      'create policy %I on public.%I for insert to authenticated
         with check (owner_id = (select auth.uid()))',
      t || '_insert', t);

    execute format(
      'create policy %I on public.%I for update to authenticated
         using (owner_id = (select auth.uid()))
         with check (owner_id = (select auth.uid()))',
      t || '_update', t);

    execute format(
      'create policy %I on public.%I for delete to authenticated
         using (owner_id = (select auth.uid()))',
      t || '_delete', t);
  end loop;
end;
$$;

-- profiles: kendi profilini, onaylı olduğun sahibin profilini ve sana izin
-- isteyenlerin profilini görebilirsin; sadece kendininkini güncelleyebilirsin.
alter table public.profiles enable row level security;

create policy profiles_select on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or public.has_view_access(id)
    or exists (
      select 1 from public.access_grants g
       where g.owner_id = (select auth.uid()) and g.requester_id = profiles.id
    )
  );

create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- access_grants: isteyen "bekliyor" olarak kayıt açar; sadece sahibi karar verir.
alter table public.access_grants enable row level security;

create policy access_grants_select on public.access_grants for select to authenticated
  using (owner_id = (select auth.uid()) or requester_id = (select auth.uid()));

create policy access_grants_insert on public.access_grants for insert to authenticated
  with check (requester_id = (select auth.uid()) and status = 'bekliyor');

create policy access_grants_update on public.access_grants for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy access_grants_delete on public.access_grants for delete to authenticated
  using (owner_id = (select auth.uid()) or requester_id = (select auth.uid()));


-- ---------------------------------------------------------------------------
-- 13) Özet görünümü: kat panosu için (ilerleme %, kontrol sayıları, pim sayıları)
--     security_invoker: izleyici de kendi yetkisi kadar görür.
-- ---------------------------------------------------------------------------
create or replace view public.unit_stats
with (security_invoker = true) as
select
  u.id        as unit_id,
  u.owner_id,
  (select round(avg(l.value_numeric), 1)
     from public.logs l
    where l.unit_id = u.id and l.answer_type = 'yuzde'
      and l.value_numeric is not null and l.deleted_at is null) as progress_pct,
  (select count(*) from public.unit_checks c
    where c.unit_id = u.id and c.deleted_at is null) as checks_total,
  (select count(*) from public.unit_checks c
    where c.unit_id = u.id and c.deleted_at is null and c.status = 'onaylandi') as checks_done,
  (select count(*) from public.pins p join public.sheets s on s.id = p.sheet_id
    where s.unit_id = u.id and s.is_current and s.deleted_at is null
      and p.deleted_at is null and p.status = 'kirmizi') as pins_red,
  (select count(*) from public.pins p join public.sheets s on s.id = p.sheet_id
    where s.unit_id = u.id and s.is_current and s.deleted_at is null
      and p.deleted_at is null and p.status = 'sari') as pins_yellow,
  (select count(*) from public.pins p join public.sheets s on s.id = p.sheet_id
    where s.unit_id = u.id and s.is_current and s.deleted_at is null
      and p.deleted_at is null and p.status = 'yesil') as pins_green
from public.units u
where u.deleted_at is null;


-- ---------------------------------------------------------------------------
-- 14) DOSYA DEPOLAMA (Storage)
--     sheets: sadece PDF, en fazla 30 MB.   photos: JPEG/PNG/WebP, en fazla 10 MB.
--     Dosya yolu her zaman "<sahip_id>/..." ile başlamalı.
--     NOT: Supabase ücretsiz planda tek dosya sınırı 50 MB'dır.
--     Bu bölüm izin hatası verirse bana yaz; aynı kuralları panelden
--     (Storage -> Policies) elle de kurabiliriz.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('sheets', 'sheets', false, 31457280, array['application/pdf']),
  ('photos', 'photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy files_insert on storage.objects for insert to authenticated
  with check (
    bucket_id in ('sheets', 'photos')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy files_update on storage.objects for update to authenticated
  using (
    bucket_id in ('sheets', 'photos')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy files_delete on storage.objects for delete to authenticated
  using (
    bucket_id in ('sheets', 'photos')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy files_select on storage.objects for select to authenticated
  using (
    bucket_id in ('sheets', 'photos')
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (
        select 1 from public.access_grants g
         where g.owner_id::text = (storage.foldername(name))[1]
           and g.requester_id = (select auth.uid())
           and g.status = 'onaylandi'
      )
    )
  );


-- ---------------------------------------------------------------------------
-- 15) API izinleri (Data API'nin tablolara erişimi; RLS yine geçerli)
-- ---------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on
  public.profiles, public.access_grants, public.units, public.subcontractors,
  public.sheets, public.pins, public.check_template_items, public.unit_checks,
  public.logs, public.user_settings
  to authenticated;
grant select on public.unit_stats to authenticated;
grant execute on function public.has_view_access(uuid) to authenticated;
create index units_updated_idx on public.units (owner_id, updated_at);
create index sheets_updated_idx on public.sheets (owner_id, updated_at);
create index pins_updated_idx on public.pins (owner_id, updated_at);
create index unit_checks_updated_idx on public.unit_checks (owner_id, updated_at);
create index logs_updated_idx on public.logs (owner_id, updated_at);
