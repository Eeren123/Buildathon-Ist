// Pure helpers that shape API data for the charts. No math the backend already did is redone here
// except layout (percentages of a whole, positions on an axis).

export const aspectLabels = {
  product_quality: "Ürün kalitesi",
  performance: "Performans",
  durability: "Dayanıklılık",
  ease_of_use: "Kullanım kolaylığı",
  design: "Tasarım",
  price_performance: "Fiyat / performans",
  battery_power: "Pil / güç",
  customer_support: "Müşteri desteği",
  delivery_experience: "Teslimat",
  installation_setup: "Kurulum",
  reliability: "Güvenilirlik",
  other: "Diğer",
};

/** Sentiment as three diverging buckets: positive | mixed+neutral (midpoint) | negative. */
export function sentimentSegments(distribution) {
  const d = distribution ?? {};
  const raw = [
    { key: "positive", label: "Olumlu", count: d.positive ?? 0 },
    { key: "neutral", label: "Karışık / nötr", count: (d.mixed ?? 0) + (d.neutral ?? 0) },
    { key: "negative", label: "Olumsuz", count: d.negative ?? 0 },
  ];
  const total = raw.reduce((sum, s) => sum + s.count, 0);
  if (!total) return { total: 0, segments: [] };
  return { total, segments: raw.map((s) => ({ ...s, percent: Math.round((s.count / total) * 100) })) };
}

/** Rows for the diverging aspect chart, scaled to the largest arm so both sides share one axis. */
export function aspectRows(breakdown, limit = 6) {
  const rows = (breakdown ?? [])
    .filter((r) => r.positive + r.negative > 0)
    .slice(0, limit)
    .map((r) => ({ ...r, label: aspectLabels[r.category] ?? r.category }));
  const max = Math.max(1, ...rows.map((r) => Math.max(r.positive, r.negative)));
  return { rows, max };
}

/** Star distribution, 5 → 1, with the largest bucket as the scale. */
export function ratingRows(distribution) {
  const d = distribution ?? {};
  const rows = [5, 4, 3, 2, 1].map((star) => ({ star, count: d[String(star)] ?? 0 }));
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  const max = Math.max(1, ...rows.map((r) => r.count));
  return { rows, total, max };
}

/** Points for the price strip: only variant-matched, same-currency listings with a price. */
export function pricePoints(snapshot) {
  const market = snapshot?.marketAnalysis;
  const stats = market?.priceStatistics;
  if (!stats) return null;
  const compared = new Set(market.comparedListingRefs ?? []);
  const points = (snapshot?.listings ?? [])
    .filter((l) => compared.has(l.ref) && Number.isFinite(l.price) && l.currency === stats.currency)
    .map((l) => ({
      ref: l.ref,
      store: l.store,
      price: l.price,
      stockStatus: l.stockStatus,
      isReference: l.ref === market.referenceListingRef,
    }));
  const span = stats.max - stats.min;
  // Pad the axis so dots at the ends are not clipped; a single price sits in the middle.
  const lo = span === 0 ? stats.min * 0.95 : stats.min - span * 0.08;
  const hi = span === 0 ? stats.max * 1.05 : stats.max + span * 0.08;
  const x = (price) => ((price - lo) / (hi - lo)) * 100;
  return {
    currency: stats.currency,
    stats,
    points: points.map((p) => ({ ...p, x: x(p.price) })),
    averageX: x(stats.average),
  };
}

/** One row per marketplace: volume, stars and the sentiment split as a share of that store's reviews. */
export function storeRows(bySource) {
  const rows = (bySource ?? []).filter((s) => s.reviewCount > 0).map((s) => {
    const { segments } = sentimentSegments(s.sentimentDistribution);
    return { ...s, segments };
  });
  const maxReviews = Math.max(1, ...rows.map((r) => r.reviewCount));
  return { rows, maxReviews };
}

/** Reviews filtered by store and sentiment bucket ("positive" | "neutral" | "negative"). */
export function filterReviews(reviews, { store = "all", sentiment = "all" } = {}) {
  const bucket = (s) => (s === "mixed" || s === "neutral" ? "neutral" : s);
  return (reviews ?? []).filter((r) => (store === "all" || r.sourceRef === store) && (sentiment === "all" || bucket(r.sentiment) === sentiment));
}
