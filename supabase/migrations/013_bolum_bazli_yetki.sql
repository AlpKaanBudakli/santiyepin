-- ŞantiyePin göç 013: bölüm bazında görüntüleme / düzenleme
-- Her bölüm (yapı ağacı, planlar, testler, kayıtlar, dosyalar, yapılacaklar, taşeronlar) için ayrı ayrı
-- "görmez / görür / düzenler" seçilebilir.
--   modules       = görebildiği bölümler (null = hepsi). Yapı ağacı izinli projede her zaman görünür.
--   edit_modules  = düzenleyebildiği bölümler. null = eski kayıt: rol ('duzenleyici') belirler.
-- Tekrar çalıştırmak zararsızdır. Eski onaylar olduğu gibi çalışır.

alter table public.access_grants add column if not exists edit_modules text[];
alter table public.access_grants drop constraint if exists access_grants_edit_modules_chk;
alter table public.access_grants add constraint access_grants_edit_modules_chk
  check (edit_modules is null or edit_modules <@ array['yapi', 'plan', 'test', 'kayit', 'dosya', 'yapilacak', 'taseron']::text[]);

-- Asıl kontrol. p_module boşsa (yapı ağacı / bölümler) düzenleme için 'yapi' izni aranır.
create or replace function public.grant_ok(p_owner uuid, p_project uuid, p_module text, p_edit boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.access_grants g
     where g.owner_id = p_owner and g.requester_id = auth.uid() and g.status = 'onaylandi'
       and (g.expires_at is null or g.expires_at > now())
       and (g.projects is null or p_project is null or p_project = any (g.projects))
       and (p_module is null or g.modules is null or p_module = any (g.modules))
       and (
         not p_edit
         or (g.edit_modules is null and g.role = 'duzenleyici')
         or coalesce(p_module, 'yapi') = any (g.edit_modules)
       )
  );
$$;
grant execute on function public.grant_ok(uuid, uuid, text, boolean) to authenticated;
