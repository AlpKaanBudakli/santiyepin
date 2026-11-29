-- ŞantiyePin göç 007: çizimlerde çizgi tipi (düz / kesikli / noktalı)
-- Tekrar çalıştırmak zararsızdır. Çalıştırılmasa da uygulama çalışır (çizgi tipi yalnızca cihazda kalır).
alter table public.markups add column if not exists dash text;
alter table public.markups drop constraint if exists markups_dash_check;
alter table public.markups add constraint markups_dash_check check (dash is null or dash in ('solid', 'dash', 'dot'));
