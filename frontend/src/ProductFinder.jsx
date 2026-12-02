import { useRef, useState } from "react";
import { analysesPath, isAnalysisId, readApiResponse } from "./api.js";
import { filterProducts } from "./catalog.js";
import { GradientBackground } from "./components/ui/dark-gradient-background.tsx";
import { formatPrice, publicUrl } from "./product-detail.js";
import { readRecentSearches, rememberSearch } from "./recent-searches.js";
import { classifyQuery } from "./search.js";

const searchDate = new Intl.DateTimeFormat("tr-TR", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function ProductPhoto({ item }) {
  const [failedUrl, setFailedUrl] = useState(null);
  const imageUrl = publicUrl(item.imageUrl);
  return (
    <div className="product-row-media" aria-hidden="true">
      {imageUrl && failedUrl !== imageUrl ? (
        <img src={imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedUrl(imageUrl)} />
      ) : (
        <span className={`product-symbol ${item.category ?? "generic"}`}><i></i></span>
      )}
    </div>
  );
}

function ProductRow({ item, busy, pending, onSelect }) {
  const title = item.title ?? item.name;
  const recent = Boolean(item.analysisId);
  const offers = item.offers ?? [];
  const maxPrice = Math.max(0, ...offers.map((offer) => offer.price));
  const reviewCount = item.reviewCount;
  const meta = [item.variant, item.store].filter(Boolean).join(" · ");
  const date = Number.isFinite(item.searchedAt) ? new Date(item.searchedAt) : null;
  const dateValid = date && Number.isFinite(date.getTime());
  const status = item.status === "failed" ? "Analiz tamamlanamadı"
    : ["completed", "partial"].includes(item.status) ? "Karşılaştırılabilir fiyat bulunamadı" : "Analiz hazırlanıyor";

  return (
    <li className={`product-row${offers.length ? " product-row-with-offers" : ""}`}>
      <ProductPhoto item={item} />
      <div className="product-row-info">
        <div className="product-row-heading">
          <div>
            <h3>{title}</h3>
            {meta && <p className="product-meta">{meta}</p>}
            {Number.isSafeInteger(reviewCount) && (
              <p className="product-row-review-count"><strong>{reviewCount.toLocaleString("tr-TR")}</strong> yorum incelendi</p>
            )}
          </div>
          {dateValid && <time className="product-row-date" dateTime={date.toISOString()}>{searchDate.format(date)}</time>}
        </div>
        {offers.length > 0 && (
          <div className="product-row-offers" role="group" aria-label="Mağaza fiyat karşılaştırması">
            {offers.map((offer, index) => (
              <div key={index} className={`product-offer${index === 0 ? " product-offer-lowest" : ""}`}>
                <span className="product-offer-store">{offer.store}{offer.stockStatus === "limited" && " · Sınırlı stok"}</span>
                <strong>{formatPrice(offer.price, offer.currency)}</strong>
                <span className="product-offer-bar" aria-hidden="true"><i style={{ width: `${offer.price / maxPrice * 100}%` }} /></span>
              </div>
            ))}
          </div>
        )}
        {recent && !offers.length && <p className="product-row-status">{status}</p>}
      </div>
      {recent ? (
        <a className="product-row-action" href={`/rapor/${item.analysisId}`} aria-label={`${title} analizini aç`}>
          <span>Analizi aç <span aria-hidden="true">→</span></span>
          {item.offerCount > 0 && <small>{item.offerCount} fiyat</small>}
        </a>
      ) : (
        <button className="product-row-action" type="button" disabled={busy} aria-busy={pending}
          aria-label={`${title} için analiz başlat`} onClick={() => onSelect(item.url, item)}>
          <span>{pending ? "Başlatılıyor" : "Analiz et"} {!pending && <span aria-hidden="true">→</span>}</span>
          {pending && <span className="spinner" aria-hidden="true"></span>}
        </button>
      )}
    </li>
  );
}

export function ProductFinder({ onAnalysisStarted }) {
  const [query, setQuery] = useState("");
  const [recentSearches] = useState(readRecentSearches);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState("");
  const searchField = useRef(null);
  const activeRequest = useRef(false);
  const lastAttempt = useRef(null);
  const input = classifyQuery(query);
  const searchingByName = input.kind === "name";
  const items = searchingByName ? filterProducts(input.value) : recentSearches;
  const listTitle = searchingByName ? "Arama sonuçları" : "Son aramalar";
  const inputError = input.kind === "invalid-url" ? "https:// veya http:// ile başlayan bir ürün linki girin." : "";

  async function start(productUrl, product) {
    if (activeRequest.current) return;
    activeRequest.current = true;
    setError("");
    setPending({ productId: product?.id ?? null });

    try {
      if (lastAttempt.current?.productUrl !== productUrl) {
        lastAttempt.current = { productUrl, key: crypto.randomUUID() };
      }

      const response = await fetch(analysesPath, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": lastAttempt.current.key },
        body: JSON.stringify({ productUrl }),
      });
      const body = await readApiResponse(response);
      if (response.status !== 202 || !isAnalysisId(body.analysisId)) {
        throw new Error("Analiz kimliği alınamadı. Lütfen tekrar deneyin.");
      }
      lastAttempt.current = null;
      rememberSearch({ analysisId: body.analysisId, productUrl, product, status: body.status });
      onAnalysisStarted(body.analysisId, product?.name);
    } catch (failure) {
      if (failure.code === "DEPENDENCY_UNAVAILABLE") lastAttempt.current = null;
      setError(failure instanceof TypeError ? "Analiz servisine ulaşılamadı. Lütfen tekrar deneyin." : failure.message);
    } finally {
      activeRequest.current = false;
      setPending(null);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (input.kind === "url") void start(input.value);
  }

  return (
    <GradientBackground className="finder-background">
      <main className="workspace finder-workspace">
        <div className="finder-hero">
          <div className="page-intro">
            <h1>Ürün Ara ve Analiz Et</h1>
            <p>Ürün adını yazın veya ürün linkini yapıştırın.</p>
          </div>

          <form className="search-form" onSubmit={submit}>
            <label className="sr-only" htmlFor="product-search">Ürün adı veya ürün linki</label>
            <div className="search-field">
              <span className="search-icon" aria-hidden="true"></span>
              <input
                id="product-search"
                ref={searchField}
                autoComplete="off"
                spellCheck={false}
                type="text"
                enterKeyHint="search"
                placeholder="Ürün adı veya ürün linki"
                value={query}
                aria-invalid={Boolean(inputError)}
                aria-describedby={inputError || error ? "search-message" : undefined}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setError("");
                }}
              />
              {query && <button className="clear-search" type="button" aria-label="Aramayı temizle"
                onClick={() => { setQuery(""); setError(""); searchField.current?.focus(); }}>×</button>}
            </div>
            <button className="primary-button" type="submit" disabled={input.kind !== "url" || Boolean(pending)}>
              {pending?.productId === null ? "Başlatılıyor" : "Analiz et"}
              {pending?.productId === null ? <span className="spinner" aria-hidden="true"></span> : <span aria-hidden="true">→</span>}
            </button>
          </form>
        </div>
        {(inputError || error) && <p className="search-message" id="search-message" role="alert">{inputError || error}</p>}
        {pending && <p className="sr-only" role="status">Canlı analiz başlatılıyor.</p>}

        <section className="product-list" aria-labelledby="product-list-title">
          <div className="product-list-title">
            <h2 id="product-list-title">{listTitle}</h2>
            {items.length > 0 && <span className="result-count" role="status">{items.length} {searchingByName ? "ürün" : "arama"}</span>}
          </div>

          {items.length > 0 ? (
            <ul className="product-rows" role="list">
              {items.map((item) => (
                <ProductRow key={item.analysisId ?? item.id} item={item} busy={Boolean(pending)}
                  pending={Boolean(pending && pending.productId === item.id)} onSelect={start} />
              ))}
            </ul>
          ) : (
            <div className="empty-state" role="status">
              <h3>{searchingByName ? "Ürün bulunamadı" : "Henüz arama yok"}</h3>
              <p>{searchingByName ? "Başka bir ad deneyin veya ürünün linkini yapıştırın." : "Analiz başlattığınız ürünler burada görünecek."}</p>
            </div>
          )}
        </section>
      </main>
    </GradientBackground>
  );
}
