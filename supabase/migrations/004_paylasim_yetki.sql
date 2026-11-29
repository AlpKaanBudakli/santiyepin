-- ŞantiyePin göç 004: erişim yetkileri (görüntüleme / düzenleme)
-- Tekrar çalıştırmak zararsızdır. 003'ten SONRA çalıştırılmalı.

-- 1) Yetki türü
alter table public.access_grants add column if not exists role text not null default 'izleyici';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'access_grants_role_chk') then
    alter table public.access_grants add constraint access_grants_role_chk check (role in ('izleyici', 'duzenleyici'));
  end if;
end $$;

-- 2) Düzenleme yetkisi var mı?
create or replace function public.has_edit_access(target_owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.access_grants g
     where g.owner_id = target_owner and g.requester_id = auth.uid()
       and g.status = 'onaylandi' and g.role = 'duzenleyici'
  );
$$;
grant execute on function public.has_edit_access(uuid) to authenticated;

-- 3) Veri tabloları: sahibi + düzenleme yetkilisi yazabilir; silme (kalıcı) sadece sahibi
do $$
declare t text;
begin
  foreach t in array array['units','subcontractors','sheets','pins','unit_checks','logs','markup_layers','markups'] loop
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (owner_id = (select auth.uid()) or public.has_edit_access(owner_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (owner_id = (select auth.uid()) or public.has_edit_access(owner_id)) with check (owner_id = (select auth.uid()) or public.has_edit_access(owner_id))', t || '_update', t);
  end loop;
end $$;

-- 4) Erişim istekleri: isteyen sadece "bekliyor + görüntüleme" açabilir; karar ve yetki sahibinde
drop policy if exists access_grants_insert on public.access_grants;
create policy access_grants_insert on public.access_grants for insert to authenticated
  with check (requester_id = (select auth.uid()) and status = 'bekliyor' and role = 'izleyici');

-- 5) Profiller: istek gönderdiğin hesabın adını da görebilirsin
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or exists (select 1 from public.access_grants g where g.owner_id = (select auth.uid()) and g.requester_id = profiles.id)
    or exists (select 1 from public.access_grants g where g.requester_id = (select auth.uid()) and g.owner_id = profiles.id)
  );

-- 6) Dosyalar: düzenleme yetkilisi sahibin klasörüne yükleyebilir
drop policy if exists files_insert on storage.objects;
create policy files_insert on storage.objects for insert to authenticated
  with check (
    bucket_id in ('sheets', 'photos')
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.access_grants g
                  where g.owner_id::text = (storage.foldername(name))[1]
                    and g.requester_id = (select auth.uid())
                    and g.status = 'onaylandi' and g.role = 'duzenleyici')
    )
  );
drop policy if exists files_update on storage.objects;
create policy files_update on storage.objects for update to authenticated
  using (
    bucket_id in ('sheets', 'photos')
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.access_grants g
                  where g.owner_id::text = (storage.foldername(name))[1]
                    and g.requester_id = (select auth.uid())
                    and g.status = 'onaylandi' and g.role = 'duzenleyici')
    )
  );

-- 7) Kayıt olmadan önce kullanıcı adı boş mu?
create or replace function public.username_available(p_username text)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.profiles where lower(username) = lower(trim(both '@' from trim(p_username))));
$$;
grant execute on function public.username_available(text) to anon, authenticated;

-- 8) Kullanıcı adını sonradan değiştirmek için (benzersizlik korunur)
grant update (username, full_name) on public.profiles to authenticated;
