# Context.io uygulama akışı ve iş bölümü

[Yarışma gereksinimleri](yarisma-gereksinimleri.md) zorunlu kapsamı tanımlar. Uygulama, [backend OpenAPI sözleşmesini](../backend/docs/openapi.json) esas alır. Ürün detayı için açık entegrasyon maddeleri [backend devir notlarında](backend-devir-notlari.md) yer alır.

## Ürün Bul

İlk ekranda tek bir arama alanı ve Elektronik, Ev ve Mutfak ve Yaşam gruplarına ayrılmış 15 resmî ürün kartı bulunur. Ürün adı, varyant ve mağaza kompakt kartta gösterilir.

- Ürün adı girildiğinde frontend kataloğu filtreler. Kart seçimi o ürüne ait resmî URL’yi kullanır.
- Geçerli URL, **Analiz et** ile gönderilir. Başlatma isteği sonuçlanırken yeni gönderim engellenir. Hata olursa giriş korunur.
- Analiz kabul edildiğinde frontend `/rapor/{analysisId}` adresini açar ve Analiz görünümünde iş durumunu gösterir.

## Akış diyagramı

```mermaid
flowchart TD
    start["Ürün Bul · Ad veya link"] -->|Ürün adı| catalog["15 ürünlük filtrelenebilir katalog"]
    start -->|Geçerli URL| submit["Analiz et"]
    catalog -->|Kart seçimi| submit
    submit --> create["POST /api/v1/analyses · productUrl ve seller"]
    create -->|Hata| feedback["Girişi koru ve hatayı göster"]
    feedback --> start
    create -->|202 ve analysisId| analysis["Ürün detayı · Varsayılan Analiz"]
    analysis -->|Satış Kiti sekmesi| kit["Satış Kiti · Yayın önizlemesi"]
    kit -->|Analiz sekmesi| analysis
```

## API ve iş bölümü

| Adım | Frontend | Backend |
| --- | --- | --- |
| Ürün seçimi | Resmî 15 ürünü gösterir, ad ve kategori filtresini uygular, seçilen URL’yi alır. | Gönderilen ürün URL’sini doğrular. |
| `POST /api/v1/analyses` | Sunucu bağlantısı `role: "seller"`, ürün linki, Türkçe ve TRY tercihlerini iletir. Analiz anahtarı sunucu tarafında kalır. | Kullanım limitini uygular, canlı işi başlatır, `202` ve `analysisId` döner. |
| `GET /api/v1/analyses/{id}` | Analiz görünümü canlı durumu ve ilerlemeyi gösterir. | Aşamaları ve hazır olan kısmi sonuçları sunar. |
| `GET /api/v1/analyses/{id}/report` | `report.pdfUrl` geldiğinde PDF indirme eylemini etkinleştirir. | Hazır Satış Kiti PDF’ini döndürür. |

## Ürün detayı

Varsayılan **Analiz** görünümü canlı fiyat, stok, müşteri sesi ve kaynakları gösterir. **Satış Kiti**, hazırlanan başlık, kısa açıklama, fiyat önerisi, SSS, görsel ve videoyu bir yayın önizlemesinde sunar. Her iki görünüm aynı sol galeriyi, analizi ve PDF’i kullanır.
