"""Kayıt karelerini 30 fps'lik dikey videoya çevirir: üstte adım başlığı, ortada telefon ekranı."""
import json, bisect, subprocess, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H, FPS = 750, 1440, 30
BG = (31, 42, 55)          # uygulamanın üst bar rengi
ORANGE = (232, 89, 12)
F = '/usr/share/fonts/opentype/inter/'
fB = lambda s: ImageFont.truetype(F + 'Inter-Bold.otf', s)
fM = lambda s: ImageFont.truetype(F + 'Inter-Medium.otf', s)

m = json.load(open('/tmp/vid/frames/meta.json'))
ft = m['frames']
marks = m['marks']
STEPS = {
    'proje': ('Projeni oluştur', 'Adını yaz, tek dokunuşla hazır'),
    'yapi': ('Yapını kur', 'Blok, kat, daire… Virgülle ayırıp tek seferde ekle'),
    'pafta': ('Paftanı yükle', 'Her bölüme PDF planını ekle, adını sen ver'),
    'pim': ('Eksiği plana işaretle', '“+ Eksik”e bas, eksiğin yerine dokun'),
    'foto': ('Fotoğraf ve not ekle', 'Ne eksik, ne zamana kadar: hepsi pimde'),
    'kapat': ('İş bitince kapat', '“Sonra” fotoğrafıyla kanıtı kalsın'),
    'ozet': ('Hepsi özette', 'Açık, devam eden, biten ve ilerleme yüzdesi'),
    'dosya': ('Dosyalar cebinde', 'Sözleşme, şartname, tutanak; internetsiz de açılır'),
    'daha': ('Ve dahası', 'Yapılacaklar, taşeronlar, PDF rapor, ekip paylaşımı'),
}
order = [k for k in STEPS]

# telefon ekranı yerleşimi
SH = 1190
SW = round(780 * SH / 1688)
SX, SY = (W - SW) // 2, 215
R = 34

mask = Image.new('L', (SW, SH), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, SW - 1, SH - 1), R, fill=255)

base = Image.new('RGB', (W, H), BG)
# hafif ışık
glow = Image.new('L', (W, H), 0)
ImageDraw.Draw(glow).ellipse((-200, 150, W + 200, H + 200), fill=40)
glow = glow.filter(ImageFilter.GaussianBlur(120))
base = Image.composite(Image.new('RGB', (W, H), (48, 64, 82)), base, glow)
plain = base.copy()
# gölge + çerçeve
sh = Image.new('L', (W, H), 0)
ImageDraw.Draw(sh).rounded_rectangle((SX - 4, SY + 10, SX + SW + 4, SY + SH + 18), R + 4, fill=150)
sh = sh.filter(ImageFilter.GaussianBlur(18))
base = Image.composite(Image.new('RGB', (W, H), (10, 14, 20)), base, sh)
ImageDraw.Draw(base).rounded_rectangle((SX - 7, SY - 7, SX + SW + 6, SY + SH + 6), R + 7, fill=(12, 17, 24))

cache = {}
def screen(k):
    if k not in cache:
        if len(cache) > 6:
            cache.clear()
        cache[k] = Image.open(f'/tmp/vid/frames/f{k:05d}.jpg').convert('RGB').resize((SW, SH), Image.LANCZOS)
    return cache[k]

def wrap(d, text, font, maxw):
    words, lines, cur = text.split(), [], ''
    for w_ in words:
        t = (cur + ' ' + w_).strip()
        if d.textlength(t, font=font) <= maxw:
            cur = t
        else:
            lines.append(cur); cur = w_
    lines.append(cur)
    return lines

def caption(img, key, a, total_prog):
    """a: 0..1 giriş animasyonu"""
    d = ImageDraw.Draw(img, 'RGBA')
    n = order.index(key) + 1
    title, sub = STEPS[key]
    dy = int((1 - a) * 14)
    al = int(255 * a)
    # adım rozeti
    cx, cy = 62, 78 + dy
    d.ellipse((cx - 26, cy - 26, cx + 26, cy + 26), fill=ORANGE + (al,))
    num = str(n)
    fn = fB(28)
    d.text((cx, cy + 1), num, font=fn, fill=(255, 255, 255, al), anchor='mm')
    d.text((106, cy + 2), title, font=fB(44), fill=(255, 255, 255, al), anchor='lm')
    y = 128 + dy
    for line in wrap(d, sub, fM(27), W - 106 - 40)[:2]:
        d.text((106, y), line, font=fM(27), fill=(203, 213, 225, al))
        y += 36
    # alt ilerleme
    d.rounded_rectangle((SX, H - 30, SX + SW, H - 24), 3, fill=(255, 255, 255, 40))
    d.rounded_rectangle((SX, H - 30, SX + max(6, int(SW * total_prog)), H - 24), 3, fill=ORANGE + (255,))

def card(lines, sub=None, logo=True):
    img = plain.copy()
    d = ImageDraw.Draw(img)
    y = H // 2 - 170
    if logo:
        ic = Image.open('/home/claude/santiyepin/public/icon-512.png').convert('RGBA').resize((150, 150), Image.LANCZOS)
        img.paste(ic, ((W - 150) // 2, y), ic)
        y += 200
    for i, (t, f, c) in enumerate(lines):
        d.text((W // 2, y), t, font=f, fill=c, anchor='mm')
        y += f.size + 26
    return img

# zaman çizelgesi
t0 = marks[0]['t'] - 0.4
t_end = marks[-1]['t'] + 0.2
dur = t_end - t0
INTRO, OUTRO = 2.4, 3.6
intro = card([('ŞantiyePin', fB(64), (255, 255, 255)), ('1 dakikada kullanım', fM(32), (203, 213, 225))])
outro = card([('Hazırsın!', fB(60), (255, 255, 255)), ('Kolay gelsin.', fM(34), (203, 213, 225)), ('', fM(20), (0, 0, 0)), ('Tekrar izlemek için:', fM(26), (148, 163, 184)), ('Daha fazla → Nasıl kullanılır', fB(28), (251, 146, 60))])

out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/vid/tanitim.mp4'
ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                       '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], stdin=subprocess.PIPE)

def fade(a, b, n):
    for i in range(n):
        ff.stdin.write(Image.blend(a, b, i / n).tobytes())

total = int((INTRO + dur + OUTRO) * FPS)
for i in range(int(INTRO * FPS)):
    ff.stdin.write(intro.tobytes())
first = None
prev = intro
nfr = int(dur * FPS)
for i in range(nfr):
    t = t0 + i / FPS
    k = max(0, bisect.bisect_right(ft, t) - 1)
    img = base.copy()
    img.paste(screen(k), (SX, SY), mask)
    mi = max(0, bisect.bisect_right([x['t'] for x in marks], t) - 1)
    key = marks[mi]['id']
    if key in STEPS:
        a = min(1, (t - marks[mi]['t']) / 0.35)
        a = 1 - (1 - a) ** 3
        caption(img, key, a, (i + INTRO * FPS) / total)
    if i == 0:
        fade(intro, img, 10)
    ff.stdin.write(img.tobytes())
    prev = img
fade(prev, outro, 12)
for i in range(int(OUTRO * FPS)):
    ff.stdin.write(outro.tobytes())
ff.stdin.close(); ff.wait()
print('ok', out, round(INTRO + dur + OUTRO, 1), 's')
