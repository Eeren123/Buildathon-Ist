import { EvidenceLinks } from "./EvidenceLinks.jsx";

const levels = { high: { label: "Yüksek", value: 3 }, medium: { label: "Orta", value: 2 }, low: { label: "Düşük", value: 1 }, unknown: { label: "Belirsiz", value: 0 } };

function LevelMeter({ title, level, reason, index }) {
  const l = levels[level] ?? levels.unknown;
  return (
    <div className="mk-meter">
      <span className="kpi-label">{title}</span>
      <strong>{l.label}</strong>
      <span className="mk-steps" aria-hidden="true">{[1, 2, 3].map((n) => <i key={n} className={n <= l.value ? "on" : ""} />)}</span>
      {reason?.text && <p>{reason.text} <EvidenceLinks references={reason.evidence} index={index} compact /></p>}
    </div>
  );
}

/** Marketing agent (Wiro): demand/competition from real signals, positioning, channels, campaign ideas. */
export function MarketingReview({ review, index }) {
  if (!review) return null;
  return (
    <section className="detail-section marketing-review" aria-label="Pazarlama ajanı değerlendirmesi">
      <h2>Pazarlama ajanı <span className="mk-badge">Yapay zekâ</span></h2>
      {review.verdict?.text && <p className="mk-verdict">{review.verdict.text} <EvidenceLinks references={review.verdict.evidence} index={index} compact /></p>}
      <div className="mk-meters">
        <LevelMeter title="Talep" level={review.demandLevel} reason={review.demandReason} index={index} />
        <LevelMeter title="Rekabet" level={review.competitionLevel} reason={review.competitionReason} index={index} />
      </div>
      <dl className="mk-facts">
        {review.positioning?.text && <div><dt>Konumlandırma</dt><dd>{review.positioning.text} <EvidenceLinks references={review.positioning.evidence} index={index} compact /></dd></div>}
        {review.targetAudience?.text && <div><dt>Hedef kitle</dt><dd>{review.targetAudience.text} <EvidenceLinks references={review.targetAudience.evidence} index={index} compact /></dd></div>}
      </dl>
      {review.channels?.length > 0 && (
        <div className="mk-list"><h3>Öncelikli kanallar</h3><ul>{review.channels.slice(0, 3).map((c, i) => <li key={i}>{c.text} <EvidenceLinks references={c.evidence} index={index} compact /></li>)}</ul></div>
      )}
      {review.campaignIdeas?.length > 0 && (
        <div className="mk-list"><h3>Kampanya fikirleri</h3><ul>{review.campaignIdeas.slice(0, 3).map((c, i) => <li key={i}>{c.text} <EvidenceLinks references={c.evidence} index={index} compact /></li>)}</ul></div>
      )}
      {review.dataLimits && <p className="viz-note">{review.dataLimits}</p>}
    </section>
  );
}
