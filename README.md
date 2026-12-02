# Ses Pusula · Adobe Premiere Pro

Windows için yerel çalışan Jump Cut paneli. Seçilen mikrofon kanalındaki sessizlikleri bulur ve aynı aralıkları bütün ses ve görüntü kanallarından çıkarır. Sonuç ayrı bir sekans kopyasında açılır.

Kurulum ve kullanım için [Premiere-Kurulum.md](Premiere-Kurulum.md) dosyasına bak.

- `premiere-uxp/` panel kaynakları
- `premiere_jumpcut_bridge.py` yerel iş kuyruğu
- `premiere_audio.py` FFmpeg ve analiz alt süreci
- `premiere_vad_worker.py` Silero konuşma tespiti
- `.runtime/` taşınabilir Python, paketler ve Silero modeli
- `vendor/` paketle gelen FFmpeg
