# Ses Pusula · Premiere Pro Jump Cut

Temiz mikrofon kanalındaki sessizlikleri çevrimdışı tespit eder. Aynı aralıkları tüm ses ve görüntü kanallarından çıkarır ve sonucu ayrı bir sekans kopyasında açar.

**Windows x64 · Premiere Pro 25.6+ · UXP 0.3.5**

<img src="docs/images/premiere-panel.png" alt="Ses Pusula panelinde mikrofon kanalı seçimi ve Jump Cut düğmesi" width="420">

*Panel kaynaklarından alınan tarayıcı önizlemesi.*

| Ölçüm | Sonuç |
| --- | --- |
| Kesim planı hesabı | **297 ms → 3,2 ms** · 4.000 klip ve 10.000 aralıkla sentetik ölçüm |
| Asgari sessizlik eşiği | **96 ms** · Kesimler sessizliğin içindeki tam sekans karelerine hizalanır |
| Motor karşılaştırması | **20 saniyelik gerçek kayıt** · Temizlik öncesi ve sonrası motor aynı 4 konuşma aralığını buldu |

Plan hesabı ölçümü yalnızca kesim planını kapsar. Premiere’de gerçek bir sekansın kesimi, konuşma sonları ve oynatma senkronu henüz uçtan uca doğrulanmadı.

## Kurulum ve kullanım

[0.3.5 CCX paketini indir](https://github.com/godzago/sespusula-silence-cutter-premierepro/blob/main/SesPusula-Premiere-0.3.5.ccx) · [Kurulum kılavuzu](Premiere-Kurulum.md)

Premiere’de **Window → UXP Plugins → Ses Pusula** panelini aç, mikrofon kanalını seç ve **Jump Cut uygula** düğmesine bas.

Geçiş, hız değişimi veya altyazı kanalı bulunan sekanslar destek kapsamı dışında.
