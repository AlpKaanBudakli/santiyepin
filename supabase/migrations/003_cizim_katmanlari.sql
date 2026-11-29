-- ŞantiyePin göç 003 (002'yi de içerir, tekrar çalıştırmak zararsız)
-- 1) Pim termin / kapanış
alter table public.pins add column if not exists due_date date;
alter table public.pins add column if not exists closed_at timestamptz;

-- 2) Pafta üzerindeki çizim katmanları ve çizimler
create table if not exists public.markup_layers (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  sheet_id    uuid not null references public.sheets (id) on delete cascade,
  name        text not null,
  color       text not null default '#d92d20',
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create table if not exists public.markups (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  sheet_id    uuid not null references public.sheets (id) on delete cascade,
  layer_id    uuid not null references public.markup_layers (id) on delete cascade,
  kind        text not null,
  pts         jsonb not null,
  color       text not null,
  width       numeric not null default 3,
  text        text,
  size        numeric,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create index if not exists markups_sheet_idx on public.markups (sheet_id);
alter table public.markups drop constraint if exists markups_kind_check;
alter table public.markups add constraint markups_kind_check check (kind in ('pen','line','arrow','rect','ellipse','text','cloud','area','stamp'));
create index if not exists markups_updated_idx on public.markups (owner_id, updated_at);
create index if not exists markup_layers_updated_idx on public.markup_layers (owner_id, updated_at);

-- 3) Güvenlik: sahibi her şeyi yapar, onaylı izleyici sadece okur
do $$
declare t text;
begin
  foreach t in array array['markup_layers', 'markups'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete', t);
    execute format('create policy %I on public.%I for select to authenticated using (owner_id = (select auth.uid()) or public.has_view_access(owner_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (owner_id = (select auth.uid()))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (owner_id = (select auth.uid()))', t || '_delete', t);
  end loop;
end $$;
grant select, insert, update, delete on public.markup_layers, public.markups to authenticated;

-- 4) updated_at her eklemede ve güncellemede SUNUCU saatiyle yazılsın
--    (çevrimdışı eklenen kayıtlar diğer cihazlara kaçmadan ulaşsın)
do $$
declare t text;
begin
  foreach t in array array['units','subcontractors','sheets','pins','check_template_items','unit_checks','logs','user_settings','markup_layers','markups'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_set_updated_at', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.set_updated_at()', t || '_set_updated_at', t);
  end loop;
end $$;
