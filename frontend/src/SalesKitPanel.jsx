import { EvidenceLinks } from "./EvidenceLinks.jsx";
import { MarketingReview } from "./MarketingReview.jsx";
import { formatPrice, getSuggestedPrice, publicUrl } from "./product-detail.js";

export function SalesKitPanel({ snapshot, index, finished }) {
  const decision = snapshot?.decision?.role === "seller" ? snapshot.decision : null;
  const suggested = getSuggestedPrice(snapshot);
  const title = decision?.recommendedTitle?.text;
  const description = decision?.recommendedDescription?.text;
  const originalTitle = snapshot?.product?.title;
  const beforeAfter = originalTitle && title && originalTitle.trim() !== title.trim();
  const originalUrl = publicUrl(snapshot?.productUrl);
  const faq = decision?.faqAnswers ?? [];
  const insights = snapshot?.customerInsights;
  const praised = (insights?.likedRanked ?? insights?.topLiked ?? []).slice(0, 3);
  const fixes = (insights?.complaintsRanked ?? insights?.topComplaints ?? []).slice(0, 2);

  return (
    <div className="detail-stack">
      <MarketingReview review={decision?.marketingReview} index={index} />
      <section className="detail-section storefront-preview" aria-label="Yayın önizlemesi">
        <p className="preview-label">Yayın önizlemesi</p>
        {title ? (
          <>
            <h2>{title}</h2>
            <EvidenceLinks references={decision.recommendedTitle.evidence} index={index} />
            {(praised.length > 0 || fixes.length > 0) && (
              <div className="kit-signals" aria-label="Metnin dayandığı müşteri sinyalleri">
                {praised.map((f) => <span key={`p-${f.feature}`} className="chip positive">+ {f.feature} <small>{f.mentions} yorum</small></span>)}
                {fixes.map((f) => <span key={`c-${f.feature}`} className="chip negative">− {f.feature} <small>{f.mentions} yorum</small></span>)}
              </div>
            )}
          </>
        ) : (
          <>
            <h2>Ürün sayfası</h2>
            <p className="detail-muted">{finished ? "Satış metni oluşturulamadı." : "Satış metni hazırlanıyor."}</p>
          </>
        )}
        {suggested && (
          <div className="suggested-price">
            <div>
              <span>Önerilen satış fiyatı</span>
              <strong>{formatPrice(suggested.price, suggested.currency)}</strong>
            </div>
            <p>Stoktaki {suggested.evidence.length} eşleşen teklifin ortanca fiyatı.</p>
            <EvidenceLinks references={suggested.evidence} index={index} />
          </div>
        )}
        {finished && !suggested && <p className="detail-muted">Fiyat önerisi için stokta eşleşen teklif bulunamadı.</p>}
        {description && (
          <div className="storefront-description">
            <p>{description}</p>
            <EvidenceLinks references={decision.recommendedDescription.evidence} index={index} />
          </div>
        )}
      </section>
      {faq.length > 0 && (
        <section className="detail-section">
          <h2>Sık sorulan sorular</h2>
          <div className="faq-list">
            {faq.map((item, i) => (
              <details key={i}>
                <summary>{item.question}</summary>
                <p>{item.answer}</p>
                <EvidenceLinks references={item.evidence} index={index} />
              </details>
            ))}
          </div>
        </section>
      )}
      {beforeAfter && (
        <section className="detail-section">
          <h2>Önce / Sonra</h2>
          <dl className="before-after">
            <div>
              <dt>Kaynak başlık</dt>
              <dd>{originalUrl ? <a href={originalUrl} target="_blank" rel="noreferrer">{originalTitle}</a> : originalTitle}</dd>
            </div>
            <div>
              <dt>Önerilen başlık</dt>
              <dd>{title}</dd>
            </div>
          </dl>
          <EvidenceLinks references={decision.recommendedTitle.evidence} index={index} />
        </section>
      )}
    </div>
  );
}
