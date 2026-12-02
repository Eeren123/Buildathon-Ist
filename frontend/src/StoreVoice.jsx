import { useState } from "react";
import { EvidenceLinks } from "./EvidenceLinks.jsx";
import { publicUrl } from "./product-detail.js";
import { filterReviews, storeRows } from "./chart-data.js";

const sentimentLabels = { positive: "Olumlu", neutral: "Nötr", mixed: "Karışık", negative: "Olumsuz" };

/** The agent's reading of all stores together, plus how the stores differ. */
/** The agent's overall verdict on the product, shown under the product image. */
export function ProductVerdict({ synthesis, index }) {
  const summary = synthesis?.overallSummary;
  if (!summary?.text) return null;
  return (
    <section className="product-verdict" aria-label="Yapay zekâ genel değerlendirmesi">
      <h3>Yapay zekâ değerlendirmesi</h3>
      <p>{summary.text} {summary.evidence?.length > 0 && <EvidenceLinks references={summary.evidence} index={index} compact />}</p>
    </section>
  );
}

export function AgentReading({ synthesis, index }) {
  const [open, setOpen] = useState(false);
  const summary = null; // the overall verdict lives under the product image (ProductVerdict)
  const comparison = synthesis?.storeComparison ?? [];
  if (!comparison.length) return null;
  return (
    <section className="agent-reading">
      <h3>Mağaza karşılaştırması <span>yapay zekâ yorumu</span></h3>
      {summary?.text && (
        <p className={`agent-summary${open ? "" : " clamped"}`}>
          {summary.text} {summary?.evidence?.length > 0 && <EvidenceLinks references={summary.evidence} index={index} compact />}
        </p>
      )}
      {summary?.text?.length > 180 && (
        <button type="button" className="link-button" onClick={() => setOpen(!open)}>{open ? "Daha az" : "Devamını oku"}</button>
      )}
      {comparison.length > 0 && (
        <details className="agent-more">
        <summary>Mağazalar arasındaki farklar ({comparison.length})</summary>
        <ul className="agent-points">
          {comparison.map((c, i) => (
            <li key={i}>
              <p>{c.text} <EvidenceLinks references={c.evidence} index={index} compact /></p>
            </li>
          ))}
        </ul>
        </details>
      )}
    </section>
  );
}

/** One row per marketplace: review volume, average stars and that store's sentiment split. */
export function StoreBreakdown({ bySource }) {
  const { rows, maxReviews } = storeRows(bySource);
  if (!rows.length) return null;
  return (
    <figure className="viz store-breakdown">
      <figcaption className="viz-title">Mağazalara göre müşteri sesi <span>{rows.length} mağaza</span></figcaption>
      <ul className="viz-legend">
        <li><i className="sentiment-positive" aria-hidden="true" />Olumlu</li>
        <li><i className="sentiment-neutral" aria-hidden="true" />Karışık / nötr</li>
        <li><i className="sentiment-negative" aria-hidden="true" />Olumsuz</li>
      </ul>
      <div className="store-rows">
        {rows.map((r) => (
          <div key={r.sourceRef} className="store-row">
            <div className="store-head">
              <strong>{r.store}</strong>
              <span>
                {Number.isFinite(r.storeTotalRatings)
                  ? `Mağazada ${r.storeTotalRatings.toLocaleString("tr-TR")} değerlendirme${Number.isFinite(r.storeAverageRating) ? ` · ★ ${r.storeAverageRating.toLocaleString("tr-TR")}` : ""} · ${r.reviewCount} yorum metni analiz edildi`
                  : `${r.reviewCount} yorum${Number.isFinite(r.averageRating) ? ` · ★ ${r.averageRating.toLocaleString("tr-TR")}` : ""}`}
              </span>
            </div>
            <div className="store-bar-track" style={{ width: `${Math.max(18, (r.reviewCount / maxReviews) * 100)}%` }}>
              <div className="viz-stack" role="img" aria-label={`${r.store}: ${r.segments.map((s) => `${s.label} %${s.percent}`).join(", ")}`}>
                {r.segments.filter((s) => s.count > 0).map((s) => (
                  <span key={s.key} className={`viz-stack-seg sentiment-${s.key}`} style={{ flexGrow: s.count }} title={`${s.label}: ${s.count} yorum (%${s.percent})`} />
                ))}
              </div>
            </div>
            {(r.topLiked?.length > 0 || r.topComplaints?.length > 0) && (
              <div className="store-chips">
                {r.topLiked?.slice(0, 2).map((f) => <span key={`l-${f.feature}`} className="chip positive">+ {f.feature}</span>)}
                {r.topComplaints?.slice(0, 2).map((f) => <span key={`c-${f.feature}`} className="chip negative">− {f.feature}</span>)}
              </div>
            )}
          </div>
        ))}
      </div>
    </figure>
  );
}

function Stars({ rating }) {
  if (!Number.isFinite(rating)) return null;
  const full = Math.round(rating);
  return <span className="review-stars" aria-label={`${rating} / 5 yıldız`}>{"★".repeat(full)}<span aria-hidden="true">{"★".repeat(5 - full)}</span></span>;
}

/** Every collected review, tagged with the store it came from. Filterable by store and sentiment. */
export function ReviewList({ reviews, bySource }) {
  const [visible, setVisible] = useState(false);
  const [store, setStore] = useState("all");
  const [sentiment, setSentiment] = useState("all");
  const [limit, setLimit] = useState(3);
  if (!reviews?.length) return null;
  const stores = (bySource ?? []).filter((s) => s.reviewCount > 0);
  const shown = filterReviews(reviews, { store, sentiment });
  if (!visible) {
    return (
      <button type="button" className="review-more reviews-toggle" onClick={() => setVisible(true)}>
        Yorumları kaynaklarıyla gör ({reviews.length})
      </button>
    );
  }
  return (
    <section className="review-list">
      <h3>Yorumlar ve kaynakları <span>{reviews.length} yorum</span></h3>
      <div className="review-filters" role="group" aria-label="Yorum filtresi">
        <button type="button" className={store === "all" ? "active" : ""} onClick={() => { setStore("all"); setLimit(3); }}>Tüm mağazalar</button>
        {stores.map((s) => (
          <button key={s.sourceRef} type="button" className={store === s.sourceRef ? "active" : ""} onClick={() => { setStore(s.sourceRef); setLimit(3); }}>
            {s.store} <small>{s.reviewCount}</small>
          </button>
        ))}
        <span className="review-filter-sep" aria-hidden="true" />
        {["all", "positive", "neutral", "negative"].map((k) => (
          <button key={k} type="button" className={sentiment === k ? "active" : ""} onClick={() => { setSentiment(k); setLimit(3); }}>
            {k === "all" ? "Hepsi" : k === "neutral" ? "Karışık / nötr" : sentimentLabels[k]}
          </button>
        ))}
      </div>
      {shown.length ? (
        <ul className="review-cards">
          {shown.slice(0, limit).map((r) => (
            <li key={r.ref} className="review-card">
              <div className="review-meta">
                {publicUrl(r.url) ? <a className="store-badge" href={publicUrl(r.url)} target="_blank" rel="noreferrer">{r.store}</a> : <span className="store-badge">{r.store}</span>}
                <Stars rating={r.rating} />
                {r.sentiment && <span className={`sentiment-tag ${r.sentiment === "mixed" ? "neutral" : r.sentiment}`}>{sentimentLabels[r.sentiment]}</span>}
                <span className="review-ref">{r.ref}</span>
              </div>
              <p>{r.text}</p>
            </li>
          ))}
        </ul>
      ) : <p className="detail-muted">Bu filtreye uyan yorum yok.</p>}
      {shown.length > limit && <button type="button" className="review-more" onClick={() => setLimit(limit + 10)}>Daha fazla göster ({shown.length - limit})</button>}
      <p className="viz-note">Yorumlar mağaza sayfalarından canlı toplandı; kullanıcı adları ve profil bilgileri saklanmaz.</p>
    </section>
  );
}
