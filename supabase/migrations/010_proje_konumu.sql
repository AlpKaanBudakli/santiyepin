-- ŞantiyePin göç 010: proje konumu (hava durumu için)
-- Tekrar çalıştırmak zararsızdır. Çalıştırılmasa da uygulama çalışır (konum yalnızca cihazda kalır).
alter table public.units add column if not exists lat double precision;
alter table public.units add column if not exists lon double precision;
alter table public.units add column if not exists place text;
