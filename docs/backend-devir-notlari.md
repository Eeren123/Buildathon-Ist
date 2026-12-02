# Ürün detayı için backend devir notları

Bu notlar Analiz, Satış Kiti ve yarışma demosunun backend ile temas ettiği noktaları tanımlar. React, rapor ve ilerleme için mevcut `GET /api/v1/analyses/{id}` yanıtını kullanır. [OpenAPI sözleşmesi](../backend/docs/openapi.json)

## 1. Müşteri kanıtı ve kaynak linki

- Yanıttaki `sources[].ref` ve `listings[].ref` üzerinden `S…` ve `L…` kanıtları kaynak URL’sine bağlanabilir.
- Yorum ve soru içgörüleri `R…` ve `Q…` kimlikleri taşıyabiliyor. Analiz yanıtı bu kimliklerin kaynak eşlemesini henüz vermiyor. Önerilen alan `evidenceSources` sözlüğü olup her kanıt kimliğini mevcut bir `sources[].ref` değerine bağlar. Örnek JSON `{"evidenceSources":{"R4":"S2","Q1":"S3"}}`.
- Eşlemede yorum sahibinin adı, profili veya yorumun ham metni gerekmez. Frontend eşleşmeyen içgörüleri kaynak bağlantısı eksik olarak işaretler. [Analiz yanıtı](../backend/src/services/analysis-view.service.ts) · [Kalıcı kaynak ilişkileri](../backend/src/repositories/product.repository.ts)

**Kabul kontrolü** · Bir yorum ve bir soru içgörüsü, tıklanabilir bağlantıyla doğru kaynak sayfasına gider.

## 2. Canlı video ve medya durumu

- Mevcut iş akışı medyayı Wiro analizi ve satış metni hazırlandıktan sonra sıraya alıyor. Yarışma demosu için video işi ilk doğrulanmış ürün fotoğrafı elde edilir edilmez başlatılmalı. Kısa sahne talimatı hazırlanırken pazar ve müşteri analizi paralel ilerleyebilir.
- Medya durumları mevcut `media[]` ve `stages.generating_media` alanları üzerinden yayınlanır. Hazır görsel ile bekleyen veya başarısız video birbirinden bağımsız gösterilir.
- Demo ortamında `MEDIA_REUSE_TTL_HOURS=0` kullanılır. Mevcut varsayılan 72 saat. Bu ayar, yarışma isteğine ait medyanın yeniden üretilmesini sağlar. [İş akışı](../backend/src/orchestrator/analysis.orchestrator.ts) · [Medya yapılandırması](../backend/src/config/env.ts)

**Kabul kontrolü** · Rastgele seçilen ürünle yeni analiz açıldığında video işi baştan izlenebilir ve tamamlanan video 5–8 saniye sürer.

## 3. PDF kapağı ve erişim

- PDF için `GET /api/v1/analyses/{id}/report`, korumalı medya için `GET /api/v1/analyses/{id}/media/{mediaId}/content` kullanılır. React bu yolları aynı origin üzerinden açar. Proxy sunucu tarafında bearer anahtarı ekler ve PDF’in `Content-Disposition` başlığını korur.
- İndirme düğmesi `report.pdfUrl` geldiğinde etkinleşir. `report.available` HTML raporu için de doğru olabilir.
- PDF video linki açık ve kalıcı bir adrese çözülmeli. Yerel backend medya yolunun kullanıldığı ortamlarda `PUBLIC_BASE_URL` uygun medya proxy’si bulunan herkese açık frontend adresini göstermeli. Sahne görseli eksikken video başarılı olursa video posteri PDF kapağı olarak kullanılabilmeli. [Rapor ve medya uçları](../backend/src/controllers/analysis.controller.ts) · [PDF video bağlantısı](../backend/src/services/report.service.ts)
- Üretim ortamı aynı origin üzerindeki analiz, PDF ve medya yollarına sunucu bağlantısı sağlamalı. Mevcut Vite bağlantısı geliştirme ve önizleme modlarında çalışır. [Frontend sunucu bağlantısı](../frontend/vite.config.js)

**Kabul kontrolü** · Paylaşılan rapor temiz bir tarayıcıda açılır. PDF tek tıkla iner ve içindeki video linki oturum açmadan oynar.
