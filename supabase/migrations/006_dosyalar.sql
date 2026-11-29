-- ŞantiyePin göç 006: proje dosyaları (klasörler, belgeler, bağlantılar, notlar)
-- 003, 004, 005'ten SONRA çalıştırılmalı. Tekrar çalıştırmak zararsızdır.

-- 1) Klasörler (iç içe olabilir) ve belgeler
create table if not exists public.doc_folders (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  project_id  uuid not null references public.units (id) on delete cascade,
  parent_id   uuid references public.doc_folders (id) on delete cascade,
  name        text not null,
  color       text not null default '#1d4ed8',
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create table if not exists public.docs (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  project_id  uuid not null references public.units (id) on delete cascade,
  folder_id   uuid references public.doc_folders (id) on delete set null,
  kind        text not null check (kind in ('file', 'link', 'note')),
  name        text not null,
  mime        text,
  size_bytes  bigint not null default 0,
  page_count  int,
  url         text,
  body        text,
  bookmarks   jsonb not null default '[]',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create index if not exists doc_folders_updated_idx on public.doc_folders (owner_id, updated_at);
create index if not exists docs_updated_idx on public.docs (owner_id, updated_at);
create index if not exists docs_project_idx on public.docs (project_id);

-- 2) Güvenlik: sahibi + düzenleme yetkilisi yazar, onaylı izleyici okur, kalıcı silme sadece sahibi
do $$
declare t text;
begin
  foreach t in array array['doc_folders', 'docs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete', t);
    execute format('create policy %I on public.%I for select to authenticated using (owner_id = (select auth.uid()) or public.has_view_access(owner_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (owner_id = (select auth.uid()) or public.has_edit_access(owner_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (owner_id = (select auth.uid()) or public.has_edit_access(owner_id)) with check (owner_id = (select auth.uid()) or public.has_edit_access(owner_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (owner_id = (select auth.uid()))', t || '_delete', t);
    execute format('drop trigger if exists %I on public.%I', t || '_set_updated_at', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.set_updated_at()', t || '_set_updated_at', t);
  end loop;
end $$;
grant select, insert, update, delete on public.doc_folders, public.docs to authenticated;

-- 3) Dosya kovası: her türlü dosya, en fazla 50 MB (ücretsiz plan sınırı)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('docs', 'docs', false, 52428800, null)
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = null;

drop policy if exists docs_files_select on storage.objects;
create policy docs_files_select on storage.objects for select to authenticated
  using (
    bucket_id = 'docs'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.access_grants g
                  where g.owner_id::text = (storage.foldername(name))[1]
                    and g.requester_id = (select auth.uid()) and g.status = 'onaylandi')
    )
  );
drop policy if exists docs_files_insert on storage.objects;
create policy docs_files_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'docs'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.access_grants g
                  where g.owner_id::text = (storage.foldername(name))[1]
                    and g.requester_id = (select auth.uid())
                    and g.status = 'onaylandi' and g.role = 'duzenleyici')
    )
  );
drop policy if exists docs_files_update on storage.objects;
create policy docs_files_update on storage.objects for update to authenticated
  using (
    bucket_id = 'docs'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.access_grants g
                  where g.owner_id::text = (storage.foldername(name))[1]
                    and g.requester_id = (select auth.uid())
                    and g.status = 'onaylandi' and g.role = 'duzenleyici')
    )
  );
drop policy if exists docs_files_delete on storage.objects;
create policy docs_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'docs' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 4) Depolama göstergesi için: bu hesabın buluttaki toplam dosya boyutu (kova bazında)
create or replace function public.my_storage_usage()
returns table (bucket text, bytes bigint) language sql stable security definer set search_path = public, storage as $$
  select o.bucket_id::text, coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
    from storage.objects o
   where (storage.foldername(o.name))[1] = auth.uid()::text
   group by o.bucket_id;
$$;
revoke all on function public.my_storage_usage() from public, anon;
grant execute on function public.my_storage_usage() to authenticated;
