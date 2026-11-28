import psycopg

SCHEMA = "/tmp/claude-0/-home-claude/566c51a2-20cf-524d-aac4-ecfee10d0b13/scratchpad/schema.sql"
MOCK = "/tmp/claude-0/-home-claude/566c51a2-20cf-524d-aac4-ecfee10d0b13/scratchpad/mock_supabase.sql"

conn = psycopg.connect("host=/tmp/pgtest port=54329 dbname=test user=postgres", autocommit=True)
cur = conn.cursor()

A = "00000000-0000-0000-0000-00000000000a"
B = "00000000-0000-0000-0000-00000000000b"

passed = 0


def ok(label):
    global passed
    passed += 1
    print(f"  PASS  {label}")


def as_user(uid):
    cur.execute("reset role")
    cur.execute("select set_config('request.jwt.claim.sub', %s, false)", (uid,))
    cur.execute("set role authenticated")


def as_admin():
    cur.execute("reset role")


def expect_fail(label, sql, params=None):
    try:
        cur.execute(sql, params)
    except Exception as e:
        ok(f"{label}  [hata: {type(e).__name__}]")
        return
    raise AssertionError("Hata vermesi gerekirdi: " + label)


def scalar(sql, params=None):
    cur.execute(sql, params)
    return cur.fetchone()[0]


def expect_eq(label, got, want):
    assert got == want, f"{label}: beklenen={want!r}, gelen={got!r}"
    ok(label)


# --- Kurulum -----------------------------------------------------------
cur.execute(open(MOCK).read())
cur.execute(open(SCHEMA).read())
cur.execute("grant usage on schema public to authenticated")
cur.execute("grant select, insert, update, delete on all tables in schema public to authenticated")
cur.execute("grant execute on all functions in schema public to authenticated")
ok("schema.sql hatasız çalıştı")

# --- Kullanıcılar ------------------------------------------------------
cur.execute("insert into auth.users (id, raw_user_meta_data) values (%s, '{\"username\":\"@Ali_Sef\",\"full_name\":\"Ali Yılmaz\"}')", (A,))
cur.execute("insert into auth.users (id, raw_user_meta_data) values (%s, '{\"username\":\"ahmet_sef\"}')", (B,))
expect_eq("profil otomatik oluştu (@ ve büyük harf temizlendi)",
          scalar("select username from public.profiles where id=%s", (A,)), "ali_sef")
expect_eq("varsayılan 5 kontrol maddesi şablona yazıldı",
          scalar("select count(*) from public.check_template_items where owner_id=%s", (A,)), 5)

# --- Sahip (A) akışı ---------------------------------------------------
as_user(A)
parsel = scalar("insert into units (unit_type, name) values ('parsel','Parsel 1') returning id")
blok = scalar("insert into units (unit_type, name, parent_id) values ('blok','A Blok', %s) returning id", (parsel,))
kat = scalar("insert into units (unit_type, name, parent_id) values ('kat','Zemin Kat', %s) returning id", (blok,))
expect_eq("owner_id otomatik dolduruldu", scalar("select owner_id::text from units where id=%s", (kat,)), A)
expect_eq("kat eklenince 5 kontrol maddesi otomatik geldi",
          scalar("select count(*) from unit_checks where unit_id=%s", (kat,)), 5)
expect_eq("parsel/blok için kontrol maddesi açılmadı",
          scalar("select count(*) from unit_checks where unit_id in (%s,%s)", (parsel, blok)), 0)

s1 = scalar("insert into sheets (unit_id, code, file_path) values (%s,'A-101',%s) returning id", (kat, f"{A}/a101_v1.pdf"))
s2 = scalar("insert into sheets (unit_id, code, file_path) values (%s,'A-101',%s) returning id", (kat, f"{A}/a101_v2.pdf"))
expect_eq("yeni yükleme revizyon 2 oldu",
          scalar("select revision from sheets where id=%s", (s2,)), 2)
expect_eq("eski revizyon güncel değil artık",
          scalar("select is_current from sheets where id=%s", (s1,)), False)
expect_eq("tek güncel pafta var",
          scalar("select count(*) from sheets where unit_id=%s and is_current", (kat,)), 1)

cur.execute("insert into pins (sheet_id, pin_no, x, y, title) values (%s,1,0.25,0.75,'Duvar çatlağı')", (s2,))
cur.execute("insert into pins (sheet_id, pin_no, x, y, status) values (%s,2,0.5,0.5,'sari')", (s2,))
cur.execute("insert into pins (sheet_id, pin_no, x, y, status) values (%s,3,0.9,0.1,'yesil')", (s1,))  # eski revizyon
expect_fail("pim x=1.5 reddedildi", "insert into pins (sheet_id, pin_no, x, y) values (%s,9,1.5,0.5)", (s2,))
expect_fail("geçersiz pim durumu reddedildi", "insert into pins (sheet_id, pin_no, x, y, status) values (%s,9,0.5,0.5,'mor')", (s2,))

cur.execute("insert into logs (unit_id, folder, title, value_numeric) values (%s,'Mekanik','Alçı',60)", (kat,))
cur.execute("insert into logs (unit_id, folder, title, value_numeric) values (%s,'Kalite','Boya',80)", (kat,))
expect_fail("yüzde 120 reddedildi", "insert into logs (unit_id, title, value_numeric) values (%s,'Hata',120)", (kat,))
cur.execute("insert into logs (title, answer_type, value_text) values ('Bağımsız not','metin','deneme')")
expect_eq("bağımsız log 'Karışık' klasörüne düştü",
          scalar("select folder from logs where unit_id is null"), "Karışık")

cur.execute("update unit_checks set status='onaylandi', approved_date=current_date, approver_note='Müşavir onayladı' "
            "where unit_id=%s and title like 'Yangın%%'", (kat,))
cur.execute("select progress_pct, checks_total, checks_done, pins_red, pins_yellow, pins_green from unit_stats where unit_id=%s", (kat,))
stats = cur.fetchone()
expect_eq("kat özeti: ilerleme=70, 5 madde, 1 onaylı, pimler 1 kırmızı/1 sarı/0 yeşil (eski revizyon sayılmaz)",
          tuple(float(v) for v in stats), (70.0, 5.0, 1.0, 1.0, 1.0, 0.0))

# --- İzleyici (B): izin öncesi -----------------------------------------
as_user(B)
expect_eq("izin öncesi B hiçbir birim göremiyor", scalar("select count(*) from units"), 0)
expect_eq("izin öncesi B pim göremiyor", scalar("select count(*) from pins"), 0)

cur.execute("select id, username from find_user('@Ali_Sef')")
expect_eq("B, A'yı @kullaniciadi ile buldu", cur.fetchone()[1], "ali_sef")
expect_eq("B kendini aramada bulamaz", scalar("select count(*) from find_user('ahmet_sef')"), 0)
expect_eq("kısmi eşleşme sonuç vermez (liste taranamaz)", scalar("select count(*) from find_user('ali')"), 0)

expect_fail("B kendi isteğini 'onaylandi' yaratamaz",
            "insert into access_grants (owner_id, status) values (%s,'onaylandi')", (A,))
cur.execute("insert into access_grants (owner_id) values (%s)", (A,))
grant_id = scalar("select id from access_grants where owner_id=%s", (A,))
cur.execute("update access_grants set status='onaylandi' where id=%s", (grant_id,))
expect_eq("B kendi isteğini onaylayamaz (0 satır güncellendi)", cur.rowcount, 0)
expect_eq("onaysız B hâlâ veri göremiyor", scalar("select count(*) from units"), 0)

# --- Sahip onaylar -----------------------------------------------------
as_user(A)
expect_eq("A, bekleyen isteği ve isteyenin profilini görüyor",
          scalar("select count(*) from access_grants g join profiles p on p.id=g.requester_id where g.status='bekliyor'"), 1)
cur.execute("update access_grants set status='onaylandi', decided_at=now() where id=%s", (grant_id,))
expect_eq("A isteği onayladı", cur.rowcount, 1)

# --- İzleyici (B): izin sonrası, SALT OKUNUR ---------------------------
as_user(B)
expect_eq("onaydan sonra B 3 birimi görüyor", scalar("select count(*) from units"), 3)
expect_eq("B 3 pimi görüyor", scalar("select count(*) from pins"), 3)
expect_eq("B 5 kontrol maddesini görüyor", scalar("select count(*) from unit_checks"), 5)
expect_eq("B kat özetini (view) görüyor", scalar("select progress_pct from unit_stats where unit_id=%s", (kat,)), 70)
expect_fail("B, A adına birim ekleyemez", "insert into units (owner_id, unit_type, name) values (%s,'kat','Sızma')", (A,))
cur.execute("update units set name='Hacklendi' where id=%s", (kat,))
expect_eq("B birim düzenleyemez (0 satır)", cur.rowcount, 0)
cur.execute("update pins set status='yesil' where sheet_id=%s", (s2,))
expect_eq("B pim düzenleyemez (0 satır)", cur.rowcount, 0)
cur.execute("delete from logs")
expect_eq("B log silemez (0 satır)", cur.rowcount, 0)
cur.execute("update unit_checks set status='onaylandi'")
expect_eq("B kontrol onaylayamaz (0 satır)", cur.rowcount, 0)

# --- Depolama kuralları -----------------------------------------------
as_admin()
cur.execute("insert into storage.objects (bucket_id, name) values ('sheets', %s), ('sheets', %s)",
            (f"{A}/a101_v2.pdf", f"{B}/benim.pdf"))
as_user(B)
expect_eq("B depoda kendi + onaylı sahibin dosyasını görüyor", scalar("select count(*) from storage.objects"), 2)
expect_fail("B, A'nın klasörüne dosya yazamaz",
            "insert into storage.objects (bucket_id, name) values ('sheets', %s)", (f"{A}/zararli.pdf",))
as_user(A)
expect_eq("A, B'nin dosyasını göremez (karşılıklı izin yok)", scalar("select count(*) from storage.objects"), 1)

# --- Kendine istek, soft delete ---------------------------------------
as_user(A)
expect_fail("kullanıcı kendine erişim isteyemez", "insert into access_grants (owner_id) values (%s)", (A,))
cur.execute("update pins set deleted_at=now() where pin_no=1")
expect_eq("soft delete: satır durur, deleted_at dolar",
          scalar("select count(*) from pins where deleted_at is not null"), 1)
expect_eq("updated_at tetikleyicisi çalışıyor",
          scalar("select updated_at > created_at from pins where pin_no=1"), True)

as_admin()
print(f"\n{passed} kontrol geçti, hiçbiri başarısız olmadı.")
