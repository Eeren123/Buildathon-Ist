import { EvidenceLinks } from "./EvidenceLinks.jsx";
import { formatPrice, publicUrl } from "./product-detail.js";
import { KpiTiles } from "./Overview.jsx";
import { AgentReading, ReviewList, StoreBreakdown } from "./StoreVoice.jsx";
import { AspectChart, FeatureCharts, PriceStrip, RatingChart, SentimentChart } from "./InsightCharts.jsx";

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
  const liked = insights?.likedRanked?.length ? insights.likedRanked : insights?.topLiked;
  const complaints = insights?.complaintsRanked?.length ? insights.complaintsRanked : insights?.topComplaints;
  const questions = synthesis?.preSaleQuestions ?? [];
  // Prefer the store-wide star counts (every rating on the store) over the sample of review texts we read.
  const storeStars = (insights?.bySource ?? []).filter((b) => b.storeStarCounts);
  const storeDistribution = storeStars.length
    ? Object.fromEntries(["1", "2", "3", "4", "5"].map((k) => [k, storeStars.reduce((a, b) => a + (b.storeStarCounts[k] ?? 0), 0)]))
    : null;
  const storeTotal = storeDistribution ? Object.values(storeDistribution).reduce((a, b) => a + b, 0) : 0;
  const storeAverage = storeTotal ? Math.round((Object.entries(storeDistribution).reduce((a, [k, v]) => a + Number(k) * v, 0) / storeTotal) * 100) / 100 : null;
  const hasData = (insights?.reviewCount ?? 0) > 0 || questions.length > 0;

  return (
    <section className="detail-section">
      <h2>Müşteri sesi</h2>
      {hasData ? (
        <div className="viz-grid">
          <AgentReading synthesis={synthesis} index={index} />
          <StoreBreakdown bySource={insights?.bySource} />
          <SentimentChart distribution={insights?.sentimentDistribution} />
          {storeTotal
            ? <RatingChart distribution={storeDistribution} average={storeAverage} scope={`değerlendirme · mağaza geneli (${storeStars.map((b) => b.store).join(", ")})`} />
            : <RatingChart distribution={insights?.ratingDistribution} average={insights?.averageRating} />}
          <AspectChart breakdown={insights?.aspectBreakdown} />
          <FeatureCharts liked={liked} complaints={complaints} index={index} />
          <section className="voice-group">
            <h3>Satın alma öncesi sorular</h3>
            {questions.length ? <ul>{questions.slice(0, 3).map((item, i) => (
              <li key={i}>
                <strong>{item.title}</strong>
                {item.detail && <p>{item.detail}</p>}
                <EvidenceLinks references={item.evidence} index={index} />
              </li>
            ))}</ul> : <p className="detail-muted">Kaynaklarda müşteri sorusu bulunamadı.</p>}
          </section>
          <ReviewList reviews={insights?.reviews} bySource={insights?.bySource} />
          {Number.isFinite(insights?.reviewCount) && (
            <p className="viz-note">{insights.reviewCount} müşteri yorumu analiz edildi ({insights?.bySource?.length || 1} mağaza). Sayılar, aynı konudan bahseden farklı yorumların sayısıdır.</p>
          )}
        </div>
      ) : <p className="detail-muted">{finished ? "Bu analizde müşteri yorumu toplanamadı." : "Yorumlar ve sorular bekleniyor."}</p>}
    </section>
  );
}

export function AnalysisPanel({ snapshot, index, finished }) {
  const market = snapshot?.marketAnalysis;
  const listings = (snapshot?.listings ?? []).filter((item) => item.listingType === "same_product" && item.variantMatchStatus === "match");
  const sources = (snapshot?.sources ?? []).filter((item) => item.status === "fetched" && publicUrl(item.url));

  return (
    <div className="detail-stack">
      <KpiTiles snapshot={snapshot} />
      <section className="detail-section">
        <h2>Pazar fiyatı ve stok</h2>
        {market?.priceStatistics ? <PriceStrip snapshot={snapshot} /> : <PriceRange market={market} />}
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
