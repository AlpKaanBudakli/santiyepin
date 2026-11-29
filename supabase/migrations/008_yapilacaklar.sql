-- ŞantiyePin göç 008: yapılacaklar listesi
-- Tekrar çalıştırmak zararsızdır. Çalıştırılmasa da uygulama çalışır (işler yalnızca cihazda kalır).
create table if not exists public.tasks (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  project_id  uuid not null references public.units (id) on delete cascade,
  unit_id     uuid references public.units (id) on delete set null,
  sub_id      uuid references public.subcontractors (id) on delete set null,
  title       text not null,
  note        text,
  due_date    date,
  done_at     timestamptz,
  important   boolean not null default false,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create index if not exists tasks_updated_idx on public.tasks (owner_id, updated_at);
create index if not exists tasks_project_idx on public.tasks (project_id);

alter table public.tasks enable row level security;
drop policy if exists tasks_select on public.tasks;
drop policy if exists tasks_insert on public.tasks;
drop policy if exists tasks_update on public.tasks;
drop policy if exists tasks_delete on public.tasks;
create policy tasks_select on public.tasks for select to authenticated using (owner_id = (select auth.uid()) or public.has_view_access(owner_id));
create policy tasks_insert on public.tasks for insert to authenticated with check (owner_id = (select auth.uid()) or public.has_edit_access(owner_id));
create policy tasks_update on public.tasks for update to authenticated using (owner_id = (select auth.uid()) or public.has_edit_access(owner_id)) with check (owner_id = (select auth.uid()) or public.has_edit_access(owner_id));
create policy tasks_delete on public.tasks for delete to authenticated using (owner_id = (select auth.uid()));
grant select, insert, update, delete on public.tasks to authenticated;

drop trigger if exists tasks_set_updated_at on public.tasks;
create trigger tasks_set_updated_at before insert or update on public.tasks for each row execute function public.set_updated_at();
