import { useRef, useState } from "react";
import { analysesPath, isAnalysisId, readApiResponse } from "./api.js";
import { categories, filterProducts } from "./catalog.js";
import { classifyQuery } from "./search.js";

function ProductCard({ product, busy, pending, onSelect }) {
  return (
    <li>
      <button
        className="product-card"
        type="button"
        disabled={busy}
        aria-busy={pending}
        onClick={() => onSelect(product.url, product.name, product.id)}
      >
        <span className={`product-symbol ${product.category}`} aria-hidden="true"><i></i></span>
        <span className="product-info">
          <strong>{product.name}</strong>
          <span className="product-meta">{product.variant} · {product.store}</span>
        </span>
        <span className={pending ? "spinner" : "card-arrow"} aria-hidden="true">{pending ? "" : "↗"}</span>
      </button>
    </li>
  );
}

export function ProductFinder({ onAnalysisStarted }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [pending, setPending] = useState(null);
  const [error, setError] = useState("");
  const searchField = useRef(null);
  const activeRequest = useRef(false);
  const lastAttempt = useRef(null);
  const input = classifyQuery(query);
  const matchingProducts = filterProducts(input.kind === "name" ? input.value : "", category);
  const inputError = input.kind === "invalid-url" ? "https:// veya http:// ile başlayan bir ürün linki girin." : "";

  async function start(productUrl, productName, productId) {
    if (activeRequest.current) return;
    activeRequest.current = true;
    setError("");
    setPending({ productId });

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
      onAnalysisStarted(body.analysisId, productName);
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
    if (input.kind === "url") void start(input.value, undefined, null);
  }

  return (
    <main className="workspace">
      <div className="page-intro">
        <h1>Ürün Bul</h1>
        <p>Katalogda ürün adıyla arayın veya herkese açık bir ürün linki yapıştırın.</p>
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
      {(inputError || error) && <p className="search-message" id="search-message" role="alert">{inputError || error}</p>}
      <p className="sr-only" role="status">{pending ? "Canlı analiz başlatılıyor." : `${matchingProducts.length} ürün.`}</p>

      <section className="catalog" aria-labelledby="catalog-title">
        <div className="catalog-heading">
          <h2 id="catalog-title">Ürün kataloğu</h2>
          <span className="result-count">{matchingProducts.length} ürün</span>
        </div>
        <div className="category-controls" role="group" aria-label="Ürün kategorisi">
          {categories.map(({ id, label }) => (
            <button key={id} className="category-button" type="button" aria-pressed={category === id}
              onClick={() => setCategory(id)}>{label}</button>
          ))}
        </div>

        {matchingProducts.length > 0 ? (
          <ul className="product-grid">
            {matchingProducts.map((product) => (
              <ProductCard key={product.id} product={product} busy={Boolean(pending)}
                pending={pending?.productId === product.id} onSelect={start} />
            ))}
          </ul>
        ) : (
          <div className="empty-state">
            <h3>Ürün bulunamadı</h3>
            <p>Başka bir ad deneyin veya ürünün linkini yapıştırın.</p>
          </div>
        )}
      </section>
    </main>
  );
}
