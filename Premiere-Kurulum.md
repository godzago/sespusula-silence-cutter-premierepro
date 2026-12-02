# Ses Pusula · Premiere Pro 25.6+

1. **SesPusula-Premiere-0.3.5.ccx** dosyasını çift tıklayarak kur. Premiere açıksa paneli güncellemek için kapatıp yeniden aç.
2. **Premiere-JumpCut-Motoru.cmd** dosyasını aç ve pencereyi açık bırak.
3. Premiere içinde **Window → UXP Plugins → Ses Pusula** panelini aç. Panel bu kurulumdaki motor klasörünü otomatik arar. Klasör taşındıysa Motor klasörünü değiştir düğmesini kullan.
4. Senkronlanmış sekansı aç, temiz mikrofon kanalını seç ve **Jump Cut uygula** düğmesine bas. Başka sekansa geçersen **Sekansı yenile** düğmesini kullan.

Motor, mikrofon kliplerinin kaynak dosyasındaki ilk ses akışını çevrimdışı analiz eder. Tespit edilen sessizlikler tüm ses ve görüntü kanallarından aynı kare sınırlarıyla çıkarılır. Sonuç ayrı bir sekans olarak açılır. Geçiş, hız değişimi veya Premiere altyazı kanalı olan sekanslar desteklenmez. Konuşma bulunamazsa işlem durur.







## GitHub kaynaklarından kurulum

Windows x64 ve Python 3.12 ile depo klasöründe PowerShell açıp şu komutları çalıştır:

```powershell
py -3.12 -m venv .runtime
.\.runtime\Scripts\python.exe -m pip install faster-whisper==1.2.1 numpy==2.4.6
.\.runtime\Scripts\python.exe -m pip install --target vendor imageio-ffmpeg==0.6.0
.\.runtime\Scripts\python.exe -B premiere_jumpcut_bridge.py
```

Motor penceresini açık bırak. Yukarıdaki adımlardan CCX kurulumunu ve Premiere panelindeki işlemleri uygula. Hazır taşınabilir paketteki CMD dosyası, paketin kendi Python dizilimini kullanır.
