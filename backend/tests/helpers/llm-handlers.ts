/** Scripted MOCK responses for each Wiro schema used by the agents (tests only). */
import type { JsonCallRequest } from "../../src/services/wiro.service";

const refs = (text: string, prefix: string) => [...new Set([...text.matchAll(new RegExp(`"(?:ref|candidateId)":\\s*"(${prefix}\\d+)"`, "g"))].map((m) => m[1]!))];

export const defaultHandlers: Record<string, (req: JsonCallRequest<unknown>) => unknown> = {
  product_identity: () => ({ isProductPage: true, brand: null, model: null, variant: null, category: "Telefon", title: null, priceText: null, stockText: null, keySpecifications: [] }),
  research_plan: () => ({ searchQueries: ["Acme Phone X12 128GB Siyah"], competitorQueries: ["Acme X12 alternatif telefon"] }),
  source_classification: (req) => {
    const items = [...req.user.matchAll(/"candidateId":"(C\d+)","domain":"[^"]*","title":"([^"]*)"/g)];
    return {
      candidates: items.map(([, id, title]) => ({
        candidateId: id,
        classification: /beta/i.test(title!) ? "competitor_listing" : /inceleme/i.test(title!) ? "irrelevant" : "same_product_listing",
        reason: "mock",
      })),
    };
  },
  listing_extraction: () => ({ isProductPage: true, title: null, priceText: null, stockText: null, reviews: [], questions: [] }),
  product_profile: (req) => ({
    brand: "Acme",
    model: "X12",
    variant: "128 GB Siyah",
    category: "Telefon",
    summary: { text: "Acme Phone X12 128 GB, 6.1 inç ekranlı bir telefondur.", evidence: ["S1"] },
    keySpecifications: [{ name: "Ekran", value: "6.1 inç", evidence: ["S1"] }],
    differentiators: [{ text: "Uydurma özellik", evidence: ["S99"] }],
    missingInformation: ["Garanti süresi"],
    listingAssessments: refs(req.user, "L").map((r) => ({ listingRef: r, sameProduct: "yes", reason: "mock" })),
  }),
  review_batch: (req) => ({
    reviews: refs(req.user, "R").map((ref) => {
      const block = req.user.slice(req.user.indexOf(`"ref":"${ref}"`)).split("}")[0]!;
      const negative = /zayıf|ezik/.test(block);
      return {
        ref,
        sentiment: negative && /harika|iyi/.test(block) ? "mixed" : negative ? "negative" : "positive",
        aspects: [
          ...(/batarya/i.test(block) ? [{ category: "battery_power", polarity: "positive", feature: "batarya ömrü" }] : []),
          ...(/kamera/i.test(block) ? [{ category: "performance", polarity: "negative", feature: "gece kamerası" }] : []),
          ...(/kargo|kutu/i.test(block) ? [{ category: "delivery_experience", polarity: "negative", feature: "paketleme" }] : []),
        ],
      };
    }),
  }),
  customer_synthesis: () => ({
    likedFeatures: [{ title: "Batarya ömrü", detail: "Kullanıcılar bataryayı övüyor", evidence: ["R1", "R3"] }],
    complaints: [{ title: "Gece kamerası", detail: "Düşük ışıkta zayıf", evidence: ["R2", "R3"] }],
    recurringProblems: [{ title: "Gece kamerası", detail: "Birden fazla yorumda", evidence: ["R2", "R3"] }],
    purchaseBarriers: [{ title: "Şarj aleti yok", detail: "Kutudan şarj aleti çıkmıyor", evidence: ["Q1"] }],
    preSaleQuestions: [{ title: "Şarj aleti", detail: "Kutuda şarj aleti var mı?", evidence: ["Q1"] }],
    customerExpectations: [{ text: "Uzun pil ömrü bekleniyor", evidence: ["R1"] }],
  }),
  market_commentary: () => ({
    pricePositionSummary: { text: "Referans ilan en yüksek fiyatlı ilan.", evidence: ["STAT:reference_position", "L1"] },
    priceInsights: [{ text: "Store B daha ucuz.", evidence: ["L2", "STAT:min_price"] }],
    stockInsights: [],
    discountsObserved: [],
    competitorAdvantages: [{ competitorRef: "L4", advantage: "Daha düşük fiyat", evidence: ["L4"] }],
    marketOpportunities: [{ text: "Hayali fırsat", evidence: [] }],
  }),
  seller_decision: () => ({
    marketPosition: { text: "Fiyat ortalamanın üzerinde.", evidence: ["STAT:reference_vs_average_percent"] },
    competitorAnalysis: [{ competitorRef: "L4", summary: "Beta B7 daha ucuz.", evidence: ["L4"] }],
    customerInsights: [{ title: "Batarya", detail: "Güçlü yön", evidence: ["R1"] }],
    purchaseBarriers: [{ title: "Şarj aleti", detail: "Kutuda yok", evidence: ["Q1"] }],
    salesOpportunities: [{ title: "Batarya vurgusu", detail: "Başlıkta öne çıkar", evidence: ["R1"] }],
    recommendedTitle: { text: "Acme Phone X12 128 GB Siyah – 6.1 inç Ekran, Uzun Pil Ömrü", evidence: ["S1", "R1"] },
    recommendedDescription: { text: "6.1 inç ekran ve 4000 mAh batarya. 2 yıl garanti.", evidence: ["S1"] },
    faqAnswers: [{ question: "Şarj aleti var mı?", answer: "Hayır, kutuda sadece kablo var.", evidence: ["Q1"] }],
    imagePrompt: "Telefon modern bir masada, sabah ışığı.",
    videoPrompt: "Kamera yavaşça telefonun etrafında döner.",
    commercialRecommendations: [{ title: "Fiyat", detail: "Rakibe yaklaş", evidence: ["L99"] }],
    contentStrategy: [{ text: "Batarya testini göster", evidence: ["R1"] }],
  }),
  buyer_decision: () => ({
    productSummary: { text: "Acme Phone X12 128GB.", evidence: ["S1"] },
    bestAvailablePrice: { listingRef: "L2", comment: "Store B en ucuz.", evidence: ["L2", "STAT:min_price"] },
    priceComparisonComment: { text: "Fiyat farkı mevcut.", evidence: ["STAT:price_spread_percent"] },
    customerSentiment: { text: "Genel olarak olumlu.", evidence: ["R1"] },
    topAdvantages: [{ title: "Batarya", detail: "Uzun ömür", evidence: ["R1"] }],
    topDisadvantages: [{ title: "Gece kamerası", detail: "Zayıf", evidence: ["R2"] }],
    purchaseRisks: [{ title: "Şarj aleti yok", detail: "Ek maliyet", evidence: ["Q1"] }],
    frequentlyAskedQuestions: [{ question: "Şarj aleti var mı?", answer: "Hayır.", evidence: ["Q1"] }],
    alternativeProducts: [{ listingRef: "L4", reason: "Daha ucuz rakip", evidence: ["L4"] }],
    pricePerformance: { text: "Makul.", evidence: ["STAT:average_price"] },
    recommendation: { verdict: "good_buy", rationale: "Kanıtlar olumlu.", evidence: ["R1", "L2"] },
  }),
  media_fidelity: () => ({ sameProduct: true, differences: [], addedElements: [] }),
};
