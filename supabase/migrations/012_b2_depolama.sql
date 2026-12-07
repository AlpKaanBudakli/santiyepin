-- Backblaze B2'ye yüklenen dosyaların kaydı (kota ve kullanım için).
-- Yalnızca "b2" Edge Function'ı (service role) yazar/okur; istemciye kapalı.
create table if not exists public.b2_objects (
  path text primary key,            -- "sheets/<owner>/<id>.pdf" gibi
  owner_id uuid not null,
  bytes bigint not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists b2_objects_owner on public.b2_objects (owner_id);
alter table public.b2_objects enable row level security;
-- Politika yok: anon/authenticated erişemez, service role erişir.

-- Edge fonksiyonu (service_role) kota tablosuna yazabilsin
grant select, insert, update, delete on table public.b2_objects to service_role;
