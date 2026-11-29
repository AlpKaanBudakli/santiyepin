-- ŞantiyePin göç 009: sınırlı erişim izinleri
-- Onay verirken: hangi projeler, hangi bölümler (modüller), görüntüleme/düzenleme ve süre.
-- 003–008'den SONRA çalıştırılmalı. Tekrar çalıştırmak zararsızdır.
-- Eski onaylar (sınırsız) olduğu gibi çalışmaya devam eder: projects/modules boş = hepsi.

-- 1) İzin kaydına sınırlar
alter table public.access_grants add column if not exists projects uuid[];
alter table public.access_grants add column if not exists modules text[];
alter table public.access_grants add column if not exists expires_at timestamptz;
alter table public.access_grants drop constraint if exists access_grants_modules_chk;
alter table public.access_grants add constraint access_grants_modules_chk
  check (modules is null or modules <@ array['plan', 'test', 'kayit', 'dosya', 'yapilacak', 'taseron']::text[]);

-- 2) Genel kontroller süreyi de dikkate alsın
create or replace function public.has_view_access(target_owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.access_grants g
     where g.owner_id = target_owner and g.requester_id = auth.uid() and g.status = 'onaylandi'
       and (g.expires_at is null or g.expires_at > now())
  );
$$;
create or replace function public.has_edit_access(target_owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.access_grants g
     where g.owner_id = target_owner and g.requester_id = auth.uid() and g.status = 'onaylandi' and g.role = 'duzenleyici'
       and (g.expires_at is null or g.expires_at > now())
  );
$$;

-- 3) Asıl kontrol: bu sahibin, bu projesinde, bu modülde (düzenleme) iznim var mı?
--    p_project boşsa proje kontrolü yapılmaz (taşeronlar projeye bağlı değildir).
--    p_module boşsa modül kontrolü yapılmaz (yapı ağacı, izinli projede herkese açıktır).
create or replace function public.grant_ok(p_owner uuid, p_project uuid, p_module text, p_edit boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.access_grants g
     where g.owner_id = p_owner and g.requester_id = auth.uid() and g.status = 'onaylandi'
       and (g.expires_at is null or g.expires_at > now())
       and (not p_edit or g.role = 'duzenleyici')
       and (g.projects is null or p_project is null or p_project = any (g.projects))
       and (p_module is null or g.modules is null or p_module = any (g.modules))
  );
$$;
grant execute on function public.grant_ok(uuid, uuid, text, boolean) to authenticated;

-- Paftanın projesi
create or replace function public.sheet_project(p_sheet uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select public.unit_root(s.unit_id) from public.sheets s where s.id = p_sheet;
$$;
-- Yeni eklenen bölümün projesi (satır henüz tabloda yokken üst bölümden bulunur)
create or replace function public.unit_project(p_id uuid, p_parent uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select case when p_parent is null then p_id else public.unit_root(p_parent) end;
$$;
grant execute on function public.sheet_project(uuid) to authenticated;
grant execute on function public.unit_project(uuid, uuid) to authenticated;

-- 4) Tablo kuralları: sahibi her şeyi yapar; izinli kişi sadece izin verilen proje + modülde
do $$
declare
  r record;
  sel text;
  ed text;
begin
  for r in
    select * from (values
      ('units',          'public.unit_project(id, parent_id)',                      'null'),
      ('subcontractors', 'null',                                                    '''taseron'''),
      ('sheets',         'public.unit_root(unit_id)',                               '''plan'''),
      ('pins',           'public.sheet_project(sheet_id)',                          '''plan'''),
      ('markup_layers',  'public.sheet_project(sheet_id)',                          '''plan'''),
      ('markups',        'public.sheet_project(sheet_id)',                          '''plan'''),
      ('unit_checks',    'public.unit_root(unit_id)',                               '''test'''),
      ('logs',           'coalesce(public.unit_root(unit_id), ''00000000-0000-0000-0000-000000000000''::uuid)', '''kayit'''),
      ('doc_folders',    'project_id',                                              '''dosya'''),
      ('docs',           'project_id',                                              '''dosya'''),
      ('tasks',          'project_id',                                              '''yapilacak''')
    ) as v(t, proj, module)
  loop
    sel := format('owner_id = (select auth.uid()) or public.grant_ok(owner_id, %s, %s, false)', r.proj, r.module);
    ed := format('owner_id = (select auth.uid()) or public.grant_ok(owner_id, %s, %s, true)', r.proj, r.module);
    execute format('alter table public.%I enable row level security', r.t);
    execute format('drop policy if exists %I on public.%I', r.t || '_select', r.t);
    execute format('drop policy if exists %I on public.%I', r.t || '_insert', r.t);
    execute format('drop policy if exists %I on public.%I', r.t || '_update', r.t);
    execute format('create policy %I on public.%I for select to authenticated using (%s)', r.t || '_select', r.t, sel);
    execute format('create policy %I on public.%I for insert to authenticated with check (%s)', r.t || '_insert', r.t, ed);
    execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)', r.t || '_update', r.t, ed, ed);
  end loop;
end $$;

-- Kişisel ayarlar (damgalar, palet, şablon) paylaşılmaz
drop policy if exists user_settings_select on public.user_settings;
create policy user_settings_select on public.user_settings for select to authenticated using (owner_id = (select auth.uid()));

-- 5) Dosyalar: pafta PDF'i, fotoğraf ve belge de aynı sınırlara tabi
create or replace function public.file_grant_ok(p_bucket text, p_name text, p_edit boolean)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  o uuid;
  f text := split_part(p_name, '/', 2);
  k text := regexp_replace(f, '\.(pdf|jpg)$', '');
  proj uuid;
begin
  if split_part(p_name, '/', 1) !~ '^[0-9a-f-]{36}$' then return false; end if;
  o := split_part(p_name, '/', 1)::uuid;
  if p_bucket = 'sheets' then
    if k !~ '^[0-9a-f-]{36}$' then return false; end if;
    proj := public.sheet_project(k::uuid);
    if proj is null then return p_edit and public.grant_ok(o, null, 'plan', true); end if;
    return public.grant_ok(o, proj, 'plan', p_edit);
  elsif p_bucket = 'photos' then
    select public.sheet_project(p.sheet_id) into proj
      from public.pins p
     where p.owner_id = o and k = any (p.photo_ids || p.close_photo_ids)
     limit 1;
    -- Yeni fotoğraf (eksik kaydı henüz buluta gelmemiş): düzenleyici yükleyebilir
    if proj is null then return p_edit and public.grant_ok(o, null, 'plan', true); end if;
    return public.grant_ok(o, proj, 'plan', p_edit);
  elsif p_bucket = 'docs' then
    if k !~ '^[0-9a-f-]{36}$' then return false; end if;
    select d.project_id into proj from public.docs d where d.id = k::uuid and d.owner_id = o;
    if proj is null then return p_edit and public.grant_ok(o, null, 'dosya', true); end if;
    return public.grant_ok(o, proj, 'dosya', p_edit);
  end if;
  return false;
end;
$$;
grant execute on function public.file_grant_ok(text, text, boolean) to authenticated;

drop policy if exists files_select on storage.objects;
create policy files_select on storage.objects for select to authenticated
  using (bucket_id in ('sheets', 'photos') and ((storage.foldername(name))[1] = (select auth.uid())::text or public.file_grant_ok(bucket_id, name, false)));
drop policy if exists files_insert on storage.objects;
create policy files_insert on storage.objects for insert to authenticated
  with check (bucket_id in ('sheets', 'photos') and ((storage.foldername(name))[1] = (select auth.uid())::text or public.file_grant_ok(bucket_id, name, true)));
drop policy if exists files_update on storage.objects;
create policy files_update on storage.objects for update to authenticated
  using (bucket_id in ('sheets', 'photos') and ((storage.foldername(name))[1] = (select auth.uid())::text or public.file_grant_ok(bucket_id, name, true)));

drop policy if exists docs_files_select on storage.objects;
create policy docs_files_select on storage.objects for select to authenticated
  using (bucket_id = 'docs' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.file_grant_ok(bucket_id, name, false)));
drop policy if exists docs_files_insert on storage.objects;
create policy docs_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'docs' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.file_grant_ok(bucket_id, name, true)));
drop policy if exists docs_files_update on storage.objects;
create policy docs_files_update on storage.objects for update to authenticated
  using (bucket_id = 'docs' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.file_grant_ok(bucket_id, name, true)));
