import { formatPrice } from "./product-detail.js";

const positionLabels = {
  lowest: "En ucuz",
  below_average: "Ortalamanın altında",
  around_average: "Ortalamada",
  above_average: "Ortalamanın üstünde",
  highest: "En pahalı",
  only_source: "Tek kaynak",
};

/** The case's three questions answered as four glanceable numbers. */
export function KpiTiles({ snapshot }) {
  const market = snapshot?.marketAnalysis;
  const stats = market?.priceStatistics;
  const insights = snapshot?.customerInsights;
  const tiles = [];

  if (market?.referencePosition && Number.isFinite(market.referencePrice)) {
    const pct = market.referenceVsAveragePercent;
    tiles.push({
      key: "position",
      label: "Fiyat konumunuz",
      value: positionLabels[market.referencePosition.label] ?? market.referencePosition.label,
      sub: Number.isFinite(pct) ? `${formatPrice(market.referencePrice, market.currency)} · ortalamaya göre ${pct > 0 ? "+" : pct < 0 ? "−" : ""}%${Math.abs(pct).toLocaleString("tr-TR")}` : formatPrice(market.referencePrice, market.currency),
      tone: market.referencePosition.label === "highest" || market.referencePosition.label === "above_average" ? "negative" : "positive",
    });
  }
  if (stats && Number.isFinite(stats.min)) {
    tiles.push({
      key: "range",
      label: "Piyasa aralığı",
      value: stats.min === stats.max ? formatPrice(stats.min, stats.currency) : `${formatPrice(stats.min, stats.currency)} – ${formatPrice(stats.max, stats.currency)}`,
      sub: `${stats.count} mağaza teklifi karşılaştırıldı`,
    });
  }
  if (market?.stock) {
    const total = Object.values(market.stock).reduce((a, b) => a + b, 0);
    if (total) tiles.push({ key: "stock", label: "Stokta satan", value: `${market.stock.inStock} / ${total}`, sub: "mağazada stok var", meter: market.stock.inStock / total });
  }
  const storeRated = (insights?.bySource ?? []).filter((b) => Number.isFinite(b.storeAverageRating) && b.storeTotalRatings);
  const ratingTotal = storeRated.reduce((a, b) => a + b.storeTotalRatings, 0);
  if (ratingTotal) {
    const avg = storeRated.reduce((a, b) => a + b.storeAverageRating * b.storeTotalRatings, 0) / ratingTotal;
    tiles.push({ key: "rating", label: "Müşteri puanı", value: `★ ${avg.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`, sub: `${ratingTotal.toLocaleString("tr-TR")} değerlendirme`, meter: avg / 5 });
  } else if (insights?.reviewCount) {
    const d = insights.sentimentDistribution ?? {};
    const pos = Math.round(((d.positive ?? 0) / insights.reviewCount) * 100);
    tiles.push({ key: "sentiment", label: "Olumlu yorum", value: `%${pos}`, sub: `${insights.reviewCount} yorum analiz edildi`, meter: pos / 100 });
  }
  if (!tiles.length) return null;
  return (
    <div className="kpi-grid">
      {tiles.map((t) => (
        <div key={t.key} className={`kpi-tile ${t.tone ?? ""}`}>
          <span className="kpi-label">{t.label}</span>
          <strong className="kpi-value">{t.value}</strong>
          {Number.isFinite(t.meter) && <span className="kpi-meter" aria-hidden="true"><i style={{ width: `${Math.round(t.meter * 100)}%` }} /></span>}
          <span className="kpi-sub">{t.sub}</span>
        </div>
      ))}
    </div>
  );
}

const STEPS = [
  { key: "identifying_product", label: "Ürün", icon: "🔎" },
  { key: "collecting_data", label: "Mağazalar", icon: "🏬", also: ["planning_research"] },
  { key: "normalizing_data", label: "Yorumlar", icon: "💬" },
  { key: "analyzing_market", label: "Pazar", icon: "📊", also: ["analyzing_product"] },
  { key: "analyzing_customer", label: "Müşteri sesi", icon: "❤️" },
  { key: "generating_decision", label: "Satış metni", icon: "✍️", also: ["validating_results"] },
  { key: "generating_media", label: "Görsel & video", icon: "🎬" },
  { key: "generating_report", label: "PDF", icon: "📄" },
];

/** Visual pipeline: each step lights up as the backend finishes it. */
export function Pipeline({ stages, status }) {
  if (!stages) return null;
  const state = (step) => {
    const all = [step.key, ...(step.also ?? [])].map((k) => stages[k]);
    if (all.some((s) => s === "running")) return "running";
    if (all.every((s) => s === "done" || s === "skipped")) return "done";
    if (all.some((s) => s === "failed")) return "failed";
    return "pending";
  };
  return (
    <ol className="pipeline" aria-label="Analiz adımları">
      {STEPS.map((s) => {
        const st = status === "completed" ? (state(s) === "failed" ? "failed" : "done") : state(s);
        return (
          <li key={s.key} className={`pipeline-step ${st}`}>
            <span className="pipeline-dot" aria-hidden="true">{st === "done" ? "✓" : s.icon}</span>
            <span className="pipeline-label">{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
