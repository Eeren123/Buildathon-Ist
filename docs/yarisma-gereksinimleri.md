# Buildathon ’26 · Sinyalden Satışa

- **Takım** Context.io
- **Etkinlik** 2 Aralık 2026, İstanbul
- **Teslim ve kod dondurma** 16.30 Türkiye saati

Bu dosya yarışma kapsamını, Satış Kiti’nin kabul kriterlerini ve iki ekranlı MVP kararlarını tanımlar. Zorunlu gereksinimler genel Case ve Teslim Yönergesi ile Context.io takım kitine dayanır.

## 1. Yarışma görevi

Ajan, verilen ürünün webdeki fiyat, stok ve müşteri sinyallerini canlı toplar. Bu veriden satışa hazır bir Satış Kiti üretir ve üç soruyu yanıtlar.

1. Ürün piyasada nerede duruyor? Fiyatı ve stoku diğer sitelerde nasıl?
2. Müşteri üründe neyi önemsiyor ve hangi gerekçeyle satın almaktan vazgeçiyor?
3. Bu içgörüyle ürün sayfası nasıl iyileştirilebilir?

Yarışma, hedef kullanıcının ve neden ödeme yapacağının net olmasını ister. MVP, ürün sayfası hazırlayan veya iyileştiren e-ticaret ekiplerine hizmet eder. Sunum için önerilen örnek kullanıcı, araştırma ve içerik hazırlama süresini kısaltmak isteyen pazaryeri KOBİ’sidir.

## 2. Zorunlu girdi ve çıktı

**Girdi** herkese açık bir ürün sayfası URL’sidir. Kaynak bir pazaryeri, marka sitesi veya e-ticaret sitesi olabilir. Ürün adıyla arama isteğe bağlıdır.

**Çıktı** linki açan herkesin görebildiği bir Satış Kiti dashboard’u ve tek tıkla indirilen PDF’idir. Aşağıdaki altı bölüm iki çıktıda da bulunur.

| Bölüm | Kabul kriteri |
| --- | --- |
| Pazar kartı | Aynı ürünün farklı sitelerdeki fiyatı ve stok durumu, gözlenen fiyat aralığı ve girilen ürünün bu aralıktaki yeri görünür. |
| Müşteri sesi | En çok övülen üç özellik, en çok şikâyet edilen üç konu ve satın alma öncesi en sık sorulan sorular gösterilir. |
| Kaynak izi | Her içgörünün dayandığı sayfanın açılabilir linki bulunur. |
| Ürün sayfası metni | Müşteri sesine dayalı başlık, kısa açıklama ve en sık sorulan soruya cevap bulunur. |
| Ürün görseli | Gerçek ürün fotoğrafından üretilmiş en az bir kullanım sahnesi bulunur. |
| Ürün videosu | Üretilen video 5–8 saniye sürer. Dashboard’da video, PDF’te kapak görseli ve video linki bulunur. |

Video seslendirmesi isteğe bağlıdır. Görsel ve video gerçek ürünün özelliklerini korur ve üründe bulunmayan özellikleri göstermez.

## 3. Zorunlu sponsor akışı

| Servis | Ana akıştaki görevi |
| --- | --- |
| Wiro | Ürün linki Wiro’nun yönettiği ajan akışına gelir. Kaynak seçimi, veri çıkarma, analiz ve ürün metni Wiro üzerinden çalışır. Yönerge Wiro LLM, Agents veya Workflows kullanımına izin verir. |
| Scrape.do | İstek anında en az iki farklı web kaynağından fiyat, stok ve yorum çeker. Bu veri pazar kartını, müşteri analizini ve bunlara dayalı metni besler. |
| fal.ai | Gerçek ürün fotoğrafını temel alan kullanım görselini ve 5–8 saniyelik videoyu üretir. Video işi demonun başında başlatılır ve durumu gösterilir. |

Üç API çağrısı da canlı Satış Kiti’nin sonucunu etkiler. Yönerge, ana akışa etkisi olmayan çağrıları sponsor kullanımından saymaz. Sahnedeki ürünün fiyatı, stoku ve yorumları o istek için canlı çekilir. Hazır veri, önceden üretilmiş çıktı veya kayıtlı demo videosu sahne testinde kullanılamaz.

## 4. Erişim, veri ve kullanım kuralları

- Uygulama ve paylaşılan Satış Kiti herkese açık URL üzerinden erişilebilir. Uygulamada basit bir kullanım limiti bulunur.
- Sponsor API anahtarları sunucu tarafında tutulur. Tarayıcı koduna, herkese açık çıktılara veya repoya eklenmez.
- Kişisel veri toplanmaz ve saklanmaz. Yorum sahibinin adı ve profili kullanılmaz. Paylaşılan çıktı ve teslim örnekleri bu bilgileri içermez.
- Ürün yarışma günü geliştirilir. Hazır şablonlar, açık kaynak kütüphaneler ve AI kodlama araçları kullanılabilir. Jüri repo geçmişini inceleyebilir.
- Sponsor kredileri yarışma ürünü için kullanılır. Hesaplar başvuruda kullanılan e-posta ile açılır. Kişisel kodlar katılımcının kendi hesabında kullanılır.
- Yönergeye göre çalışmayan, kişisel veri toplayan veya yanıltıcı içerik üreten ürünler değerlendirme dışı kalır.

## 5. İki ekranlı MVP

### Onboarding

İlk ekran satıcıya **Bu ürünle ne yapmak istiyorsunuz?** sorusunu sorar. Her iki seçenek de ürün linki girişine açılır. Seçim tarayıcı oturumunda tutulur. Kullanıcı ürün linkini gönderdiğinde frontend rolü ve linki birlikte [analiz API’sine](../contracts/analyses.openapi.yaml) iletir.

| Kullanıcı seçimi | API değeri | Rapor açıldığında ilk sekme |
| --- | --- | --- |
| Ürünü yayına hazırla | `launch` | Satış Kiti |
| Mevcut sayfamı iyileştir | `optimize` | Analiz |

[Uygulama akışı ve frontend/backend iş bölümü](akis-ve-is-bolumu.md) rol davranışını ve ekranlar ile API uçları arasındaki geçişleri tanımlar.

### Ürün raporu

Bir ürün linki tek bir rapor üretir. Kullanıcı aynı raporda **Analiz** ve **Satış Kiti** sekmeleri arasında geçer. Aynı PDF indirme işlemi her iki sekmeden erişilebilir.

| Sekme | İçerik |
| --- | --- |
| Analiz | Ürün adı ve varyantı, canlı fiyat karşılaştırma grafiği, pazaryeri fiyat ve stok tablosu, müşteri sesi ve kaynak linkleri. Grafik istek anındaki fiyatları ve girilen ürünün fiyat konumunu gösterir. |
| Satış Kiti | Önerilen satış fiyatı ve hesap dayanağı, yeni başlık, kısa açıklama, SSS cevabı, Önce / Sonra örneği, kullanım görseli ve kısa video. |

- **Fiyat önerisi.** Aynı varyanta ait doğrulanmış ve stokta olan tekliflerin ortanca fiyatı kullanılır. Teklif sayısı ve kaynakları fiyatın yanında görünür. Uygun teklif bulunamazsa hesap durumu gösterilir. Bu metrik gözlenen piyasa tekliflerini temel alır.
- **Önce / Sonra.** Ürün sayfasındaki mevcut ifade veya eksik cevap, Wiro’nun önerdiği değişiklikle yan yana gösterilir. Kart, değişikliği tetikleyen yorum veya sorunun kaynağını ve eklenmeye hazır metni içerir.
- **Varyant kontrolü.** Fiyat karşılaştırmasında ürünün modeli ve varyantı eşleştirilir. Örneğin AirPods Pro USB-C ile Lightning ayrı tutulur.
- **Ortak video durumu.** Gerçek ürün fotoğrafı belirlenince video işi asenkron başlatılır. Kullanıcı Analiz ve Satış Kiti arasında geçerken işin ilerlemesini iki sekmeden de izleyebilir.
- **PDF.** İki sekmenin zorunlu içeriği tek Satış Kiti PDF’inde birleşir. Kaynak URL’leri, video kapağı ve tıklanabilir video linki PDF’te yer alır.

## 6. Sahne kabul kontrolü

Sahne sunumu en fazla üç dakika sürer. Süreyi aşan takım puan kaybeder. Sunumun başında aşağıdaki 15 üründen biri rastgele seçilir. Jüri değerlendirmesini sahnede izlediği canlı akış üzerinden yapar. 15.30’da yeni özellik geliştirme durur ve test aşaması başlar. Canlı demolar 17.00’de başlar.

- [ ] Sahnede seçilen ürünün linki girildiğinde yeni bir analiz başlar.
- [ ] Wiro kaynak seçimi, veri çıkarma, analiz ve metin adımlarını yürütür. Scrape.do en az iki kaynaktan canlı fiyat, stok ve yorum getirir.
- [ ] Analiz sekmesinde doğru varyant, fiyat aralığı, stok, müşteri özeti ve açılabilir kaynaklar görülür.
- [ ] Gerçek ürün fotoğrafından fal.ai görsel ve video üretir. Video işi demo başında başlayıp ilerleme görünür kalır.
- [ ] Satış Kiti sekmesinde yeni ürün metni, fiyat önerisinin dayanağı ve ürün medyası görülür.
- [ ] Paylaşım linki oturum açmadan açılır. Tek tıkla indirilen PDF altı zorunlu bölümü, video kapağını ve çalışan video linkini içerir.
- [ ] Sunum üç dakika içinde tamamlanır. Bir müşteri sinyalinin satış sayfasında hangi değişikliğe dönüştüğü gösterilir.

Jüri her kriteri 10 üzerinden puanlar.

| Kriter | Jürinin baktığı noktalar |
| --- | --- |
| Fikir | Hedef kullanıcının netliği ve yarışmanın üç sorusuna verilen cevabın özgünlüğü. |
| Teknik uygulama | Canlı uçtan uca çalışma, doğru ve kaynaklı veri, Wiro, Scrape.do ve fal.ai’nin kendi rollerinde kullanımı. |
| Sunum | Ürünün üç dakikada anlaşılması. |
| Ticari potansiyel | Kullanıcının ödeme gerekçesi ve çıktının satışa hazır olması. |

### Resmî test linkleri

| Ürün | Girdi |
| --- | --- |
| Apple AirPods Pro (2. nesil), USB-C | [Hepsiburada](https://www.hepsiburada.com/apple-airpods-pro-2-nesil-magsafe-sarj-kutusu-usb-c-mtjv3tu-a-pm-HBC00004XM0O7) |
| Philips Premium Airfryer XXL HD9650/90 | [Trendyol](https://www.trendyol.com/philips/premium-airfryer-xxl-rapid-air-teknolojisi-7-2-lt-1-4-kg-fat-removal-teknolojisi-hd9650-90-p-14262809) |
| La Roche-Posay Anthelios UVMune 400 SPF50+ 50 ml | [Trendyol](https://www.trendyol.com/la-roche-posay/anthelios-uvmune-400-invisible-fluid-tum-cilt-tipleri-icin-yuksek-koruma-spf50-yuz-gunes-kremi-50ml-p-5770567) |
| LEGO Classic Büyük Boy Yaratıcı Yapım Kutusu 10698 | [Toyzz Shop](https://www.toyzzshop.com/lego-classic-yaratici-yapim-kutusu-10698) |
| Logitech MX Master 3S | [Amazon.com.tr](https://www.amazon.com.tr/Logitech-Performans-Kablosuz-Ergonomik-Bluetooth/dp/B07W5JKHFZ) |
| Arzum Okka Minio Türk Kahvesi Makinesi | [Arzum](https://www.arzum.com.tr/minio-turk-kahmaksorgul-2peu) |
| Royal Canin Sterilised 37 Kedi Maması 2 kg | [Petlebi](https://www.petlebi.com/kedi-urunleri/royal-canin-sterilised-37-kisirlastirilmis-kedi-mamasi-2kg.html) |
| Sony DualSense PS5 Oyun Kolu | [MediaMarkt](https://www.mediamarkt.com.tr/tr/product/_sony-playstation-5-dualsense-controller-ios-kablolu-ve-kablosuz-oyun-kolu-beyaz-153347180.html) |
| Stanley Classic Termos 1 L | [Hepsiburada](https://www.hepsiburada.com/stanley-classic-termos-1-l-yesil-pm-HBC00006Q7YW3) |
| Atomik Alışkanlıklar, James Clear | [Kitapyurdu](https://www.kitapyurdu.com/kitap/atomik-aliskanliklar/540793.html) |
| Xiaomi Mi Robot Vacuum S10T | [Hepsiburada](https://www.hepsiburada.com/xiaomi-mi-robot-vacuum-s10t-8000pa-akilli-robot-supurge-pm-HBC000034F8D5) |
| Domyos Yoga Matı 5 mm | [Decathlon](https://www.decathlon.com.tr/p/yoga-mati-5-mm-kahverengi/_/R-p-360462) |
| Oral-B Pro 3 3500 Şarjlı Diş Fırçası | [Amazon.com.tr](https://www.amazon.com.tr/Oral-B-Pro3-3500-Edilebilir-F%C4%B1r%C3%A7as%C4%B1-Hediyeli/dp/B09DGPF71X) |
| Tefal Titanyum 2X XL Force Tava 28 cm | [Trendyol](https://www.trendyol.com/tefal/c38506-titanyum-2x-xl-force-tava-28-cm-p-102321755) |
| JBL Flip 6 Bluetooth Hoparlör | [Vatan Bilgisayar](https://www.vatanbilgisayar.com/jbl-flip6-bluetooth-hoparlor-siyah.html) |

## 7. Teslim kontrolü

16.30’a kadar yönergedeki Drive klasörünün altındaki **Context.io** takım klasörüne aşağıdaki dosyalar yüklenir.

- [ ] `BILGI.txt` içinde takım adı, canlı ürün URL’si, repo linki ve ürünün kimin hangi sorununu çözdüğünü açıklayan tek cümle.
- [ ] GitHub repo linki ve reponun ZIP kopyası. Repo özelse `info@saasbridge.co` adresine erişim.
- [ ] Scrape.do ile elde edilen örnek çıktılar ve üretilen Satış Kiti PDF’leri.
- [ ] fal.ai ile üretilen görsel ve video dosyaları.
- [ ] Sahnede dosya kullanılacaksa sunum dosyası.

16.30’dan sonra yüklenen dosyalar değerlendirmeye alınmaz. Diğer takımların klasörlerine dokunulmaz.

## Kaynaklar

- **Buildathon ’26 Case ve Teslim Yönergesi · Takımlar**, s. 1–2 girdi, çıktı ve sponsor akışı, s. 2–3 demo ve test linkleri, s. 3–4 teslim, kurallar ve puanlama.
- **Context.io takım kiti (`06-context-io.pdf`)**, s. 2–3 case ve Satış Kiti, s. 4 canlı test ve 15 ürün, s. 5–6 teslim, kurallar ve puanlama.
