// ŞantiyePin tanıtım videosu: gerçek uygulamada adım adım ekran kaydı (CDP screencast)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const OUT = '/tmp/vid/frames';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--lang=tr-TR'] });
  const ctx = await b.newContext({ timezoneId: 'Europe/Istanbul', locale: 'tr-TR', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  await ctx.route(/supabase\.co|open-meteo/, (r) => r.abort());
  // giriş yapılmış kullanıcı (sahte oturum; bulut kapalı)
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const uid = '00000000-0000-4000-8000-0000000000aa';
  const jwt = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: uid, exp, role: 'authenticated', aud: 'authenticated', email: 'alp@santiye.co' }) + '.sig';
  const sess = { access_token: jwt, refresh_token: 'r', expires_at: exp, expires_in: 86400, token_type: 'bearer', user: { id: uid, email: 'alp@santiye.co', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };
  await ctx.addInitScript(([s]) => {
    if (!localStorage.getItem('sb-qcbxnjaryuqtsfcsjvwb-auth-token')) localStorage.setItem('sb-qcbxnjaryuqtsfcsjvwb-auth-token', s)
    localStorage.setItem('sp:tourSeen', '1')
    // parmak izi: dokunulan yerde turuncu halka
    const css = '.finger{position:fixed;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(232,89,12,.25);border:3px solid rgba(232,89,12,.9);pointer-events:none;z-index:2147483647;opacity:0;transform:scale(.6);transition:opacity .15s,transform .15s}.finger.on{opacity:1;transform:scale(1)}'
    addEventListener('DOMContentLoaded', () => {
      const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st)
      const f = document.createElement('div'); f.className = 'finger'; document.body.appendChild(f)
      let t = 0
      addEventListener('pointerdown', (e) => { f.style.left = e.clientX + 'px'; f.style.top = e.clientY + 'px'; f.classList.add('on'); clearTimeout(t) }, true)
      addEventListener('pointermove', (e) => { if (e.buttons) { f.style.left = e.clientX + 'px'; f.style.top = e.clientY + 'px' } }, true)
      addEventListener('pointerup', () => { t = setTimeout(() => f.classList.remove('on'), 260) }, true)
    })
  }, [JSON.stringify(sess)]);

  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://127.0.0.1:4173/');
  await p.waitForSelector('[data-testid=project-name]');
  await p.waitForTimeout(600);

  const cdp = await ctx.newCDPSession(p);
  const frames = [];
  cdp.on('Page.screencastFrame', async (f) => {
    frames.push({ t: f.metadata.timestamp, d: f.data });
    try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }) } catch {}
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 780, maxHeight: 1688, everyNthFrame: 1 });
  const marks = [];
  const mark = (id) => marks.push({ id, t: Date.now() / 1000 });
  const wait = (ms) => p.waitForTimeout(ms);
  const tap = async (sel, after = 700) => {
    const l = p.locator(sel).first();
    await l.scrollIntoViewIfNeeded();
    const bb = await l.boundingBox();
    await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await p.mouse.down(); await wait(110); await p.mouse.up();
    await wait(after);
  };
  const tapXY = async (x, y, after = 700) => { await p.mouse.move(x, y); await p.mouse.down(); await wait(110); await p.mouse.up(); await wait(after) };
  const type = async (sel, text, after = 500) => { await p.locator(sel).first().focus(); await p.keyboard.type(text, { delay: 75 }); await wait(after) };
  const pickFile = async (sel, file, after = 900) => {
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), tap(sel, 0)]);
    await fc.setFiles(file); await wait(after);
  };

  await wait(500);
  // 1 · Proje
  mark('proje');
  await wait(900);
  await tap('[data-testid=project-name]', 300);
  await type('[data-testid=project-name]', 'Kartal Konut', 500);
  await tap('[data-testid=project-create]', 0);
  await p.waitForSelector('[data-testid=home]');
  await wait(2200);

  // 2 · Yapı ağacı
  mark('yapi');
  await tap('[data-testid=bottom-nav] >> text=Yapı ağacı', 900);
  await tap('.tadd', 400);
  await type('[data-testid=layer-name]', 'A Blok, B Blok', 600);
  await tap('[data-testid=layer-save]', 900);
  await tap('.tnode:has-text("A Blok") button.tarrow', 600);
  await tap('.tadd:has-text("A Blok içine")', 400);
  await type('[data-testid=layer-name]', 'Zemin Kat, 1. Kat, 2. Kat', 600);
  await tap('[data-testid=layer-save]', 1600);

  // 3 · Pafta
  mark('pafta');
  await tap('a.tname:has-text("Zemin Kat")', 1300);
  await pickFile('[data-testid=upload-pdf]', '/tmp/vid/A-101.pdf', 600);
  await p.waitForSelector('[data-testid=sheet-name]');
  await wait(500);
  await p.fill('[data-testid=sheet-name]', '');
  await type('[data-testid=sheet-name]', 'A-101 Zemin Kat Mimari', 500);
  await tap('[data-testid=sheet-name-save]', 1600);

  // 4 · Pim
  mark('pim');
  await tap('a.row-link', 1900);
  await tap('[data-testid=add-pin]', 900);
  // Mutfak ortası
  const st = await p.locator('svg.marks-layer').first().boundingBox();
  await tapXY(st.x + st.width * 0.53, st.y + st.height * 0.31, 1200);

  // 5 · Fotoğraf + açıklama
  mark('foto');
  await pickFile('[data-testid=pin-sheet] button:has-text("Galeri")', '/tmp/vid/catlak.jpg', 1300);
  await tap('[data-testid=pin-title]', 300);
  await type('[data-testid=pin-title]', 'Sıva çatlağı', 500);
  await tap('[data-testid=pin-sheet] >> text=3 gün', 1400);
  await tap('[data-testid=pin-sheet] .sheet-head .icon-btn, [data-testid=pin-sheet] button[aria-label=Kapat]', 1600);

  // 6 · Kapat
  mark('kapat');
  await tap('.pin', 1100);
  await tap('[data-testid=pin-sheet] >> text=Bitti', 1300);
  await pickFile('[data-testid=close-box] button:has-text("Galeriden")', '/tmp/vid/onarim.jpg', 1800);
  await tap('[data-testid=pin-sheet] .sheet-head .icon-btn, [data-testid=pin-sheet] button[aria-label=Kapat]', 1600);

  // 7 · Özet
  mark('ozet');
  await tap('header a[aria-label=Geri]', 900);
  await tap('[data-testid=bottom-nav] >> text=Özet', 2600);
  await p.mouse.wheel(0, 260); await wait(1600);
  await p.mouse.wheel(0, -260); await wait(600);

  // 8 · Dosyalar
  mark('dosya');
  await tap('[data-testid=bottom-nav] >> text=Dosyalar', 1100);
  for (const n of ['Sözleşmeler', 'Şartnameler', 'Tutanaklar']) await tap(`[data-testid=suggest-folder]:has-text("${n}")`, 450);
  await wait(1500);

  // 9 · Daha fazla
  mark('daha');
  await tap('[data-testid=bottom-nav] >> text=Daha fazla', 2600);
  mark('son');
  await wait(400);

  await cdp.send('Page.stopScreencast');
  frames.forEach((f, i) => fs.writeFileSync(`${OUT}/f${String(i).padStart(5, '0')}.jpg`, Buffer.from(f.d, 'base64')));
  fs.writeFileSync(`${OUT}/meta.json`, JSON.stringify({ frames: frames.map((f) => f.t), marks }));
  console.log('frames', frames.length, 'secs', (frames[frames.length - 1].t - frames[0].t).toFixed(1), 'errors', JSON.stringify(errs));
  await b.close();
})().catch((e) => { console.error('FAIL', e.message); process.exit(1) });
