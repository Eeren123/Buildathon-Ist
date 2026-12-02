import { EvidenceLinks } from "./EvidenceLinks.jsx";
import { formatPrice, publicUrl } from "./product-detail.js";

const stockLabels = {
  in_stock: "Stokta",
  out_of_stock: "Stokta yok",
  limited: "Sınırlı stok",
  preorder: "Ön sipariş",
  unknown: "Belirsiz",
};

function PriceRange({ market }) {
  const stats = market?.priceStatistics;
  if (!stats || !Number.isFinite(stats.min) || !Number.isFinite(stats.max)) return null;

  const reference = Number.isFinite(market.referencePrice) && market.referencePosition ? market.referencePrice : null;
  const left = stats.max === stats.min ? 50 : reference === null ? null :
    Math.max(0, Math.min(100, (reference - stats.min) / (stats.max - stats.min) * 100));

  return (
    <div className="price-range">
      <div className="price-range-values">
        <div><span>En düşük</span><strong>{formatPrice(stats.min, stats.currency)}</strong></div>
        <div><span>En yüksek</span><strong>{formatPrice(stats.max, stats.currency)}</strong></div>
      </div>
      <div className="price-range-track" aria-hidden="true">
        {reference !== null && <span className="price-marker" style={{ left: `${left}%` }}></span>}
      </div>
      <div className="price-range-caption">
        <span>{stats.count} eşleşen teklif</span>
        {reference !== null && <span>Kaynak fiyatı {formatPrice(reference, stats.currency)}</span>}
      </div>
    </div>
  );
}

function Listings({ listings, index }) {
  return (
    <div className="listing-table-wrap">
      <table className="listing-table">
        <caption className="sr-only">Aynı varyanta ait mağaza fiyatları ve stok durumu</caption>
        <thead><tr><th scope="col">Mağaza</th><th scope="col">Fiyat</th><th scope="col">Stok</th></tr></thead>
        <tbody>
          {listings.map((listing) => {
            const source = index.get(listing.ref);
            return (
              <tr key={listing.ref}>
                <td>{source ? <a href={source.url} target="_blank" rel="noreferrer">{source.label}</a> : listing.store}</td>
                <td>{formatPrice(listing.price, listing.currency)}</td>
                <td><span className={`stock-state ${listing.stockStatus}`}>{stockLabels[listing.stockStatus] ?? "Belirsiz"}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CustomerVoice({ insights, index, finished }) {
  const synthesis = insights?.synthesis;
  const groups = [
    { title: "En çok övülenler", items: synthesis?.likedFeatures?.length ? synthesis.likedFeatures : insights?.topLiked },
    { title: "En sık şikâyetler", items: synthesis?.complaints?.length ? synthesis.complaints : insights?.topComplaints },
    { title: "Satın alma öncesi sorular", items: synthesis?.preSaleQuestions },
  ];

  return (
    <section className="detail-section">
      <h2>Müşteri sesi</h2>
      {groups.some((group) => group.items?.length) ? (
        <div className="voice-groups">
          {groups.map(({ title, items }) => (
            <section key={title} className="voice-group">
              <h3>{title}</h3>
              {items?.length ? <ul>{items.slice(0, 3).map((item, i) => (
                <li key={i}>
                  <strong>{item.title ?? item.feature}</strong>
                  {item.detail && <p>{item.detail}</p>}
                  <EvidenceLinks references={item.evidence} index={index} />
                </li>
              ))}</ul> : <p className="detail-muted">Bu grupta içgörü bulunamadı.</p>}
            </section>
          ))}
        </div>
      ) : <p className="detail-muted">{finished ? "Bu analizde müşteri içgörüsü bulunamadı." : "Yorumlar ve sorular bekleniyor."}</p>}
    </section>
  );
}

export function AnalysisPanel({ snapshot, index, finished }) {
  const market = snapshot?.marketAnalysis;
  const listings = (snapshot?.listings ?? []).filter((item) => item.listingType === "same_product" && item.variantMatchStatus === "match");
  const sources = (snapshot?.sources ?? []).filter((item) => item.status === "fetched" && publicUrl(item.url));

  return (
    <div className="detail-stack">
      <section className="detail-section">
        <h2>Pazar fiyatı ve stok</h2>
        <PriceRange market={market} />
        {listings.length
          ? <Listings listings={listings} index={index} />
          : <p className="detail-muted">{finished ? "Aynı varyanta ait doğrulanmış teklif bulunamadı." : "Mağaza teklifleri bekleniyor."}</p>}
      </section>
      <CustomerVoice insights={snapshot?.customerInsights} index={index} finished={finished} />
      {sources.length > 0 && (
        <section className="detail-section">
          <h2>Kaynaklar</h2>
          <ul className="source-list">
            {sources.map((source) => <li key={source.ref}>
              <a href={publicUrl(source.url)} target="_blank" rel="noreferrer">{source.name}</a>
            </li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
