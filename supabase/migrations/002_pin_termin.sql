-- ŞantiyePin: pimlere termin (son tarih) ve kapanış zamanı
alter table public.pins add column if not exists due_date date;
alter table public.pins add column if not exists closed_at timestamptz;
create index if not exists pins_due_idx on public.pins (owner_id, due_date) where deleted_at is null;
