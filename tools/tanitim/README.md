# Tanıtım videosu (public/tanitim.mp4)

Arayüz değişince videoyu yeniden üretmek için:

1. `python3 plan.py` (örnek pafta: /tmp/vid/A-101.pdf) ve `python3 photo.py` (çatlak fotoğrafı)
2. `npx vite build && npx vite preview --port 4173` açıkken
   `LANG=tr_TR.UTF-8 LANGUAGE=tr_TR:tr node rec.cjs` (gerçek uygulamada ekran kaydı → /tmp/vid/frames)
3. `python3 compose.py public/tanitim.mp4` (başlıklar + 30 fps dikey video)
4. Kapak: `ffmpeg -ss 0.5 -i public/tanitim.mp4 -frames:v 1 -q:v 4 public/tanitim.jpg`
