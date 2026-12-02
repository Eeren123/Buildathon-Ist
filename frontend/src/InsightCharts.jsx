import { useState } from "react";
import { EvidenceLinks } from "./EvidenceLinks.jsx";
import { formatPrice } from "./product-detail.js";
import { aspectRows, pricePoints, ratingRows, sentimentSegments } from "./chart-data.js";

const stockLabels = { in_stock: "Stokta", out_of_stock: "Stokta yok", limited: "Sınırlı stok", preorder: "Ön sipariş", unknown: "Stok belirsiz" };

/** Small hover tooltip shared by every chart: one line of text next to the pointer. */
function useTooltip() {
  const [tip, setTip] = useState(null);
  const bind = (text) => ({
    onMouseEnter: (e) => setTip({ text, x: e.clientX, y: e.clientY }),
    onMouseMove: (e) => setTip({ text, x: e.clientX, y: e.clientY }),
    onMouseLeave: () => setTip(null),
    onFocus: (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      setTip({ text, x: r.left + r.width / 2, y: r.top });
    },
    onBlur: () => setTip(null),
    tabIndex: 0,
    "aria-label": text,
  });
  const node = tip && (
    <div className="viz-tooltip" role="tooltip" style={{ left: tip.x + 12, top: tip.y - 36 }}>{tip.text}</div>
  );
  return [bind, node];
}

export function SentimentChart({ distribution }) {
  const [bind, tooltip] = useTooltip();
  const { total, segments } = sentimentSegments(distribution);
  if (!total) return null;
  return (
    <figure className="viz">
      <figcaption className="viz-title">Müşteri duygusu <span>{total} yorum</span></figcaption>
      <div className="viz-stack" role="img" aria-label={segments.map((s) => `${s.label} %${s.percent}`).join(", ")}>
        {segments.filter((s) => s.count > 0).map((s) => (
          <span key={s.key} className={`viz-stack-seg sentiment-${s.key}`} style={{ flexGrow: s.count }}
            {...bind(`${s.label}: ${s.count} yorum (%${s.percent})`)} />
        ))}
      </div>
      <ul className="viz-legend">
        {segments.map((s) => (
          <li key={s.key}><i className={`sentiment-${s.key}`} aria-hidden="true" />{s.label} <strong>%{s.percent}</strong> <span>({s.count})</span></li>
        ))}
      </ul>
      {tooltip}
    </figure>
  );
}

export function RatingChart({ distribution, average, scope }) {
  const [bind, tooltip] = useTooltip();
  const { rows, total, max } = ratingRows(distribution);
  if (!total) return null;
  return (
    <figure className="viz">
      <figcaption className="viz-title">
        Yıldız dağılımı {Number.isFinite(average) && <span>ortalama {average.toLocaleString("tr-TR")} / 5 · {total.toLocaleString("tr-TR")} {scope ?? "puanlı yorum"}</span>}
      </figcaption>
      <div className="viz-bars">
        {rows.map((r) => (
          <div key={r.star} className="viz-bar-row">
            <span className="viz-bar-label">{r.star} ★</span>
            <span className="viz-bar-track">
              {r.count > 0 && <span className="viz-bar single" style={{ width: `${(r.count / max) * 100}%` }} {...bind(`${r.star} yıldız: ${r.count} yorum`)} />}
            </span>
            <span className="viz-bar-value">{r.count.toLocaleString("tr-TR")}</span>
          </div>
        ))}
      </div>
      {tooltip}
    </figure>
  );
}

export function AspectChart({ breakdown }) {
  const [bind, tooltip] = useTooltip();
  const { rows, max } = aspectRows(breakdown);
  if (!rows.length) return null;
  return (
    <figure className="viz">
      <figcaption className="viz-title">Konulara göre görüşler <span>bahsedilme sayısı</span></figcaption>
      <ul className="viz-legend">
        <li><i className="sentiment-negative" aria-hidden="true" />Olumsuz</li>
        <li><i className="sentiment-positive" aria-hidden="true" />Olumlu</li>
      </ul>
      <div className="viz-diverging">
        {rows.map((r) => (
          <div key={r.category} className="viz-div-row">
            <span className="viz-div-label">{r.label}</span>
            <span className="viz-div-side left">
              {r.negative > 0 && <>
                <span className="viz-div-value">{r.negative}</span>
                <span className="viz-bar sentiment-negative" style={{ width: `${(r.negative / max) * 100}%` }} {...bind(`${r.label}: ${r.negative} olumsuz`)} />
              </>}
            </span>
            <span className="viz-div-axis" aria-hidden="true" />
            <span className="viz-div-side right">
              {r.positive > 0 && <>
                <span className="viz-bar sentiment-positive" style={{ width: `${(r.positive / max) * 100}%` }} {...bind(`${r.label}: ${r.positive} olumlu`)} />
                <span className="viz-div-value">{r.positive}</span>
              </>}
            </span>
          </div>
        ))}
      </div>
      {tooltip}
    </figure>
  );
}

function FeatureList({ title, items, tone, index, emptyText }) {
  const [bind, tooltip] = useTooltip();
  const max = Math.max(1, ...items.map((f) => f.mentions));
  return (
    <section className="viz-feature-group">
      <h3>{title}</h3>
      {items.length ? (
        <ol className="viz-bars">
          {items.slice(0, 5).map((f) => (
            <li key={`${f.category}-${f.feature}`} className="viz-feature">
              <div className="viz-bar-row">
                <span className="viz-bar-label wide">{f.feature}</span>
                <span className="viz-bar-track">
                  <span className={`viz-bar sentiment-${tone}`} style={{ width: `${(f.mentions / max) * 100}%` }} {...bind(`${f.feature}: ${f.mentions} yorumda`)} />
                </span>
                <span className="viz-bar-value">{f.mentions}<EvidenceLinks references={f.evidence} index={index} compact /></span>
              </div>
            </li>
          ))}
        </ol>
      ) : <p className="detail-muted">{emptyText}</p>}
      {tooltip}
    </section>
  );
}

export function FeatureCharts({ liked, complaints, index }) {
  return (
    <div className="viz-feature-grid">
      <FeatureList title="En çok övülenler" items={liked ?? []} tone="positive" index={index} emptyText="Övülen özellik bulunamadı." />
      <FeatureList title="En sık şikâyetler" items={complaints ?? []} tone="negative" index={index} emptyText="Şikâyet bulunamadı." />
    </div>
  );
}

export function PriceStrip({ snapshot }) {
  const [bind, tooltip] = useTooltip();
  const data = pricePoints(snapshot);
  if (!data || !data.points.length) return null;
  const { stats, currency } = data;
  const spread = Number.isFinite(stats.spreadPercent) ? ` · yayılım %${stats.spreadPercent.toLocaleString("tr-TR")}` : "";
  return (
    <figure className="viz">
      <figcaption className="viz-title">Fiyat dağılımı <span>{stats.count} eşleşen teklif{spread}</span></figcaption>
      <div className="viz-strip">
        <span className="viz-strip-axis" aria-hidden="true" />
        <span className="viz-strip-avg" style={{ left: `${data.averageX}%` }} {...bind(`Ortalama: ${formatPrice(stats.average, currency)}`)}>
          <em>ort.</em>
        </span>
        {data.points.map((p) => (
          <span key={p.ref} className={`viz-strip-dot${p.isReference ? " reference" : ""}`} style={{ left: `${p.x}%` }}
            {...bind(`${p.store}: ${formatPrice(p.price, currency)} · ${stockLabels[p.stockStatus] ?? ""}${p.isReference ? " · kaynak ilan" : ""}`)} />
        ))}
      </div>
      <div className="viz-strip-scale">
        <span>{formatPrice(stats.min, currency)}<small>en düşük</small></span>
        <span>{formatPrice(stats.max, currency)}<small>en yüksek</small></span>
      </div>
      <ul className="viz-legend">
        <li><i className="dot" aria-hidden="true" />Mağaza teklifi</li>
        <li><i className="dot reference" aria-hidden="true" />Kaynak ilan</li>
        <li><i className="tick" aria-hidden="true" />Ortalama {formatPrice(stats.average, currency)}</li>
      </ul>
      {tooltip}
    </figure>
  );
}
