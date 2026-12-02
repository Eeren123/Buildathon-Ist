# Frontend Entegrasyon Rehberi

Bu rehber, backend kodunu okumadan AI Commerce Intelligence API'sini kullanmak için yeterlidir.
Tam şema: `GET /openapi.json` (veya `docs/openapi.json`); etkileşimli: `GET /docs` (Swagger UI).

## 1. Kimlik doğrulama
Her istek: `Authorization: Bearer aci_...` (backend tarafında `npm run user:create -- --email x@y.com` ile üretilir).
API anahtarını **tarayıcıda saklamayın / repoya koymayın**; tercihen frontend'in kendi sunucu tarafı
(BFF/proxy) bu anahtarı eklesin. Wiro / Scrape.do / fal anahtarları hiçbir zaman frontend'e gönderilmez.

## 2. Akış
```
POST /api/v1/analyses                 → 202 { analysisId, status: "queued", eventsUrl, resultUrl }
GET  /api/v1/analyses/:id/events      → SSE: ilerleme (aşama, %)
GET  /api/v1/analyses/:id             → sonuç (kısmi sonuçlar da gelir)
GET  /api/v1/analyses/:id/report      → PDF (?format=html → HTML)
GET  /api/v1/analyses/:id/metrics     → token / kredi / maliyet / süre
```

### Analiz başlatma
```http
POST /api/v1/analyses
Authorization: Bearer aci_...
Idempotency-Key: 6c0e...          (opsiyonel; çift tıklamada aynı analizi döndürür)
Content-Type: application/json

{ "productUrl": "https://...", "language": "tr", "currency": "TRY" }
```
- Tüm analizler **satıcı** analizidir (satış kiti + kullanım sahnesi görseli + 5 sn video). `role` alanı gönderilmesine gerek yoktur; gönderilirse yalnızca `"seller"` kabul edilir, `"buyer"` 400 döner.
- Hatalar: `400 VALIDATION_ERROR | INVALID_URL | URL_NOT_ALLOWED`, `401`, `402 BUDGET_EXCEEDED`, `429 RATE_LIMITED`, `503`.
  Gövde her zaman `{ "error": { "code", "message", "requestId" } }`.

### Canlı ilerleme (SSE)
`EventSource` header gönderemediği için bu uçta `?access_token=` kabul edilir:
```js
const es = new EventSource(`${API}/api/v1/analyses/${id}/events?access_token=${key}`);
es.addEventListener("snapshot", (e) => render(JSON.parse(e.data)));   // ilk durum
es.addEventListener("stage",    (e) => update(JSON.parse(e.data)));   // { stage, stageState, status, progress, message }
es.addEventListener("warning",  (e) => toast(JSON.parse(e.data).warning));
es.addEventListener("completed",(e) => { es.close(); loadResult(); }); // status: completed | partial
es.addEventListener("failed",   (e) => { es.close(); loadResult(); });
```
Bağlantı koparsa tarayıcı `Last-Event-ID` ile otomatik devam eder (kaçan olaylar tekrar gönderilir).
SSE kullanılamıyorsa `GET /api/v1/analyses/:id` her 2–3 sn'de sorgulanabilir.

Aşamalar (`status`): `queued → validating → identifying_product → planning_research → collecting_data →
normalizing_data → analyzing_product / analyzing_customer / analyzing_market (paralel) → generating_decision →
validating_results → generating_media (yalnızca seller) → generating_report → completed | partial | failed`.
`stages` nesnesi her aşamanın durumunu verir: `pending | running | done | failed | skipped`.

## 3. Sonuç (`GET /api/v1/analyses/:id`)
| Alan | İçerik |
|---|---|
| `status`, `progress`, `stages` | Genel durum (0–100) |
| `product` | marka, model, varyant, kategori, görsel, özellikler, `missingFields`, `profile` |
| `sources[]` | `ref` (S1…), mağaza, URL, tür (`origin/same_product/competitor`), `capturedAt`, durum |
| `listings[]` | `ref` (L1…), mağaza, fiyat, para birimi, stok, `variantMatchStatus` |
| `marketAnalysis` | `priceStatistics` (min/max/ortalama/medyan — backend hesaplar), `referencePosition`, `excludedListings`, `commentary` |
| `customerInsights` | `topLiked`, `topComplaints` (yorum sayılarıyla), `sentimentDistribution`, `synthesis` (soru/engeller, `storeComparison`: mağazalar arası fark, `overallSummary`: ajanın genel yorumu). Grafik verisi: `likedRanked`, `complaintsRanked`, `aspectBreakdown`, `ratingDistribution`, `averageRating`. Çok kaynaklı yorum: `bySource[]` (mağaza başına yorum sayısı, ortalama yıldız, duygu dağılımı, öne çıkan artı/eksi) ve `reviews[]` (her yorum: `store`, `url`, `rating`, `sentiment`, `text` — kullanıcı adı yok) |
| `decision` | `marketPosition`, `competitorAnalysis`, `purchaseBarriers`, `salesOpportunities`, `recommendedTitle`, `recommendedDescription`, `faqAnswers`, `commercialRecommendations`, `contentStrategy`, `copyValidation` |
| `media[]` | seller: `image` + `video` (`mediaUrl`, `thumbnailUrl`, `durationSeconds`, `fidelityFlag`) |
| `report` | `pdfUrl`, `htmlUrl` (hazır değilse `null`) |
| `validation`, `confidence` | kanıta dayalı iddia oranı; sezgisel güven skoru (kalibre olasılık **değildir**) |
| `warnings[]`, `error` | ör. `INSUFFICIENT_SOURCES`, `MEDIA_FIDELITY`, `COPY_REVIEW_REQUIRED` |

Bölümler, aşamaları bitene kadar `null`'dır; `partial` durumunda tamamlanan bölümler yine gösterilmelidir.

### Kanıt referansları
Her iddia `evidence: ["L2", "R4", "STAT:min_price"]` taşır. Gösterim için:
`S*` → `sources`, `L*` → `listings`, `R*` → yorum, `Q*` → müşteri sorusu, `STAT:*` → `marketAnalysis` istatistiği.
Kaynaklara tıklanabilir link vermek için `S*`/`L*` → `url` eşlemesini kullanın.

### Medya
`mediaUrl` mutlak URL olabilir (S3/R2 genel URL) veya `/api/v1/analyses/:id/media/:mediaId/content` gibi
göreli bir yol olabilir — göreli ise Authorization header ile indirilmelidir (ör. `fetch` → `blob` → `URL.createObjectURL`).
`fidelityFlag: "review_required"` ise görselin yanında "manuel kontrol önerilir" uyarısı gösterin.

## 4. Rapor
`GET /api/v1/analyses/:id/report` → `application/pdf` (indirme). `409 REPORT_NOT_READY` ise henüz hazır değildir.

## 5. Önerilen ekranlar
1. URL + rol seçimi formu → POST
2. İlerleme ekranı: `progress` çubuğu + aşama listesi (`stages`) + uyarılar
3. Sonuç: fiyat tablosu (`listings` + `priceStatistics`), müşteri görüşleri, karar kartı, (seller) medya, kaynaklar, PDF butonu
