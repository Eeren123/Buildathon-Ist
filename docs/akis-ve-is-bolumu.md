# Context.io · Uygulama akışı ve iş bölümü

[Yarışma gereksinimleri](yarisma-gereksinimleri.md) zorunlu kapsamı, [OpenAPI sözleşmesi](../contracts/analyses.openapi.yaml) frontend ile backend arasındaki veri biçimini tanımlar.

## Onboarding ve rol kararı

İlk ekran **Bu ürünle ne yapmak istiyorsunuz?** sorusunu sorar. Satıcı bir seçenek belirler ve herkese açık ürün sayfası linkini girer. Rol seçimi tarayıcı oturumuna kaydedilir. Ürün linki gönderildiğinde seçim ve link birlikte API’ye gider.

| Seçenek | `role` | Raporun ilk sekmesi | İlk odak |
| --- | --- | --- | --- |
| Ürünü yayına hazırla | `launch` | Satış Kiti | Önerilen fiyat, başlık, açıklama, SSS, görsel ve video. |
| Mevcut sayfamı iyileştir | `optimize` | Analiz | Fiyat konumu ve müşteri soruları. İlgili sorudan Satış Kiti’ndeki Önce / Sonra önerisine geçilir. |

Her iki seçim aynı canlı analizi ve aynı Satış Kiti’ni üretir. Kullanıcı iki sekmeye de geçebilir ve altı zorunlu bölümü tek PDF’te indirebilir.

## Akış diyagramı

```mermaid
flowchart TD
    start["Onboarding · Bu ürünle ne yapmak istiyorsunuz?"] --> role{"Satıcının hedefi"}
    role --> launch["Ürünü yayına hazırla · launch"]
    role --> optimize["Mevcut sayfamı iyileştir · optimize"]
    launch --> link["Herkese açık ürün sayfası linkini gir"]
    optimize --> link
    link --> create["POST /api/analyses · role ve productUrl"]
    create --> accepted{"İstek kabul edildi mi?"}
    accepted -->|Hayır| feedback["Hata veya bekleme süresini göster"]
    feedback --> link
    accepted -->|Evet| job["202 · analysisId"]

    subgraph server["Backend · Canlı analiz ve üretim"]
        wiro["Wiro ürün linkini alır"]
        primary["Scrape.do · Girilen ürün sayfasını canlı getir"]
        photo["Wiro · Doğru varyantı ve gerçek ürün fotoğrafını belirle"]
        select["Wiro · Karşılaştırılacak kaynakları seç"]
        scrape["Scrape.do · En az iki canlı kaynaktan fiyat, stok ve yorum"]
        report["Wiro · Verileri çıkar, analiz et ve kaynaklı kit metnini yaz"]
        media["fal.ai · Kullanım görseli ve 5–8 saniyelik videoyu sıraya al"]
        pdf["Altı zorunlu bölümü, video kapağını ve linkini içeren PDF’i hazırla"]
        wiro --> primary
        primary --> photo
        photo --> select
        select --> scrape
        scrape --> report
        photo --> media
        report --> pdf
        media --> pdf
    end

    job --> wiro
    job --> status["GET /api/analyses/{analysisId} · İş durumunu al"]
    report -.-> status
    media -.-> status
    pdf -.-> status
    status -->|queued, running, completed| tabs{"Rolün ilk sekmesi"}
    status -->|failed| stopped["Hatayı ve hazır olan bölümleri göster"]
    tabs -->|launch| kit["Satış Kiti · Fiyat, metin, Önce / Sonra, görsel ve video"]
    tabs -->|optimize| analysis["Analiz · Fiyat, stok, müşteri sesi ve kaynaklar"]
    kit -->|Analiz sekmesi| analysis
    analysis -->|Satış Kiti sekmesi| kit
    kit --> download["PDF hazır olduğunda tek tıkla indir"]
    analysis --> download
```

### Canlı sonuç davranışı

- Wiro ürün linkini alır ve taramayı yönlendirir. Scrape.do kaynakları kullanıcı isteği sırasında çeker. Orijinal ürün fotoğrafı doğrulanır doğrulanmaz fal.ai işleri başlar. Pazar ve müşteri analizi medya üretimiyle paralel ilerler.
- `202` yanıtından sonra frontend `/rapor/{analysisId}` adresini açar ve durum API’sini iş tamamlanana veya başarısız olana kadar düzenli aralıklarla sorgular. Wiro raporu geldiğinde Analiz ve metin bölümleri görünür. Görsel ve video kendi durumlarıyla güncellenir.
- Backend raporu, görseli, 5–8 saniyelik videoyu ve PDF’i hazırladığında işi `completed` yapar. Kaynak eksiği veya üretim hatası varsa arayüz gerçek durumu gösterir. Sahnede önceden hazırlanmış çıktı gösterilemez.
- Paylaşılan rapor URL’si oturum açmadan açılır. PDF hazır olduğunda iki sekmenin de indirme eylemi aynı dosyayı sunar.

## API ve iş bölümü

| Uç veya ekran | Backend | Frontend |
| --- | --- | --- |
| Onboarding ve ürün linki girişi | `role` ve herkese açık ürün URL’sini doğrular. | İki seçeneği gösterir, seçimi oturumda tutar ve formu gönderir. |
| `POST /api/analyses` | Kullanım limitini uygular, yeni canlı işi başlatır ve `202` ile `analysisId` döner. | Başarıda rapor adresine gider. `400` için form hatasını, `429` için `Retry-After` süresini, `503` için tekrar deneme durumunu gösterir. |
| `GET /api/analyses/{analysisId}` | Wiro, Scrape.do ve fal.ai sonuçlarını iş durumuyla birlikte yayınlar. Kaynak bağlantılarını ve varyant eşleşmesini doğrular. | Aynı anlık durumdan iki sekmeyi ve medya ilerlemesini çizer. Rolün başlangıç sekmesini açar. |
| `GET /api/analyses/{analysisId}/pdf` | Hazır PDF’i dosya olarak sunar. | `pdfUrl` dolduğunda indirme eylemini etkinleştirir. |

Backend fiyatları para biriminin alt biriminde gönderir. Örneğin 219,90 TL, `TRY` ve `21990` olarak iletilir. Frontend metin içgörülerindeki `sourceIds` alanını raporun `sources` listesiyle eşleştirip kaynak linklerini gösterir. Backend, kaynak kimliklerinin aynı raporda çözülebildiğini ve fiyatların aynı varyant ile aynı para birimine ait olduğunu doğrular.

Frontend ve backend aynı sözleşmeyi esas alır. İstek, yanıt veya alan adı değiştiğinde ilk güncellenen dosya OpenAPI sözleşmesidir. Ortak entegrasyon kontrolü bir `launch` ve bir `optimize` isteğini onboarding’den kaynaklı rapora ve PDF indirmeye kadar çalıştırır.
