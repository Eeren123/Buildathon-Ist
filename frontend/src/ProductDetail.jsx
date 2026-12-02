import { useEffect, useRef, useState } from "react";
import { analysesPath, readApiResponse } from "./api.js";
import { AnalysisPanel } from "./AnalysisPanel.jsx";
import { MediaGallery } from "./MediaGallery.jsx";
import { SalesKitPanel } from "./SalesKitPanel.jsx";
import { Pipeline } from "./Overview.jsx";
import { ProductVerdict } from "./StoreVoice.jsx";
import { buildEvidenceIndex, publicUrl } from "./product-detail.js";
import { updateSearchFromReport } from "./recent-searches.js";
import "./detail.css";

const statusLabels = {
  queued: "Analiz sırada",
  validating: "Ürün linki doğrulanıyor",
  identifying_product: "Ürün belirleniyor",
  planning_research: "Kaynaklar seçiliyor",
  collecting_data: "Pazar ve müşteri verisi toplanıyor",
  normalizing_data: "Veriler karşılaştırmaya hazırlanıyor",
  analyzing_product: "Ürün analiz ediliyor",
  analyzing_customer: "Müşteri yorumları analiz ediliyor",
  analyzing_market: "Pazar verisi analiz ediliyor",
  generating_decision: "Ürün önerileri hazırlanıyor",
  validating_results: "Sonuçlar doğrulanıyor",
  generating_media: "Görsel ve video hazırlanıyor",
  generating_report: "Rapor hazırlanıyor",
  completed: "Analiz tamamlandı",
  partial: "Analiz kısmen tamamlandı",
  failed: "Analiz tamamlanamadı",
};

const finished = new Set(["completed", "partial", "failed"]);
const tabs = [{ id: "analysis", label: "Analiz" }, { id: "kit", label: "Satış Kiti" }];

export function ProductDetail({ analysisId, productName }) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [tab, setTab] = useState("analysis");
  const heading = useRef(null);
  const tabButtons = useRef({});

  useEffect(() => heading.current?.focus(), []);

  useEffect(() => {
    const controller = new AbortController();
    let timer;

    async function refresh() {
      try {
        const response = await fetch(`${analysesPath}/${analysisId}`, { signal: controller.signal });
        const result = await readApiResponse(response);
        if (controller.signal.aborted) return;
        updateSearchFromReport(analysisId, result);
        setSnapshot(result);
        setError("");
        if (!finished.has(result.status)) timer = setTimeout(refresh, 2500);
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(failure instanceof TypeError ? "Analiz durumu alınamadı." : failure.message);
        }
      }
    }

    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [analysisId, retry]);

  const status = snapshot?.status ?? "queued";
  const progress = snapshot?.progress;
  const isFinished = finished.has(status);
  const title = snapshot?.product?.title ?? productName ?? "Ürün analizi";
  const productUrl = publicUrl(snapshot?.productUrl);
  const evidence = buildEvidenceIndex(snapshot);
  const pdfUrl = `${analysesPath}/${analysisId}/report`;
  const pdfReady = snapshot?.report?.pdfUrl === pdfUrl;

  function navigateTabs(event) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const target = event.key === "Home" ? "analysis" : event.key === "End" ? "kit" : tab === "analysis" ? "kit" : "analysis";
    setTab(target);
    tabButtons.current[target]?.focus();
  }

  return (
    <main className="workspace product-detail">
      <a className="back-link" href="/"><span aria-hidden="true">←</span> Ürünlere dön</a>
      <div className="detail-header">
        <div>
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          <div className="detail-product-meta">
            {snapshot?.product?.variant && <span>{snapshot.product.variant}</span>}
            {productUrl && <a href={productUrl} target="_blank" rel="noreferrer">Kaynak ürün sayfası <span aria-hidden="true">↗</span></a>}
          </div>
        </div>
        {pdfReady
          ? <a className="primary-button detail-pdf" href={pdfUrl} download>PDF indir <span aria-hidden="true">↓</span></a>
          : <button className="primary-button detail-pdf" type="button" disabled>PDF indir</button>}
      </div>
      <section className="detail-status" aria-label="Analiz durumu">
        <div className="detail-status-row">
          <p role="status">{statusLabels[status] ?? "Analiz sürüyor"}</p>
          {!isFinished && !error && Number.isFinite(progress) && <span aria-hidden="true">%{progress}</span>}
        </div>
        {!isFinished && !error && <progress aria-label="Analiz ilerlemesi"
          max={100} value={Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : undefined} />}
        <Pipeline stages={snapshot?.stages} status={status} />
        {snapshot?.error?.message && <p className="search-message">{snapshot.error.message}</p>}
        {error && (
          <>
            <p className="search-message" role="alert">{error}</p>
            <button className="category-button" type="button" onClick={() => { setError(""); setRetry((value) => value + 1); }}>
              Durumu yeniden al
            </button>
          </>
        )}
      </section>
      <div className="detail-tabs" role="tablist" aria-label="Ürün detayları">
        {tabs.map(({ id, label }) => (
          <button key={id} ref={(element) => { tabButtons.current[id] = element; }} id={`detail-tab-${id}`}
            role="tab" type="button" aria-selected={tab === id} aria-controls={`detail-panel-${id}`}
            tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={navigateTabs}>{label}</button>
        ))}
      </div>
      <div className="detail-layout">
        <div className="detail-side">
          <MediaGallery snapshot={snapshot} tab={tab} productName={title} finished={isFinished} />
          <ProductVerdict synthesis={snapshot?.customerInsights?.synthesis} index={evidence} />
        </div>
        <div className="detail-panels">
          <div className="detail-panel" id="detail-panel-analysis" role="tabpanel" aria-labelledby="detail-tab-analysis" hidden={tab !== "analysis"}>
            {tab === "analysis" && <AnalysisPanel snapshot={snapshot} index={evidence} finished={isFinished} />}
          </div>
          <div className="detail-panel" id="detail-panel-kit" role="tabpanel" aria-labelledby="detail-tab-kit" hidden={tab !== "kit"}>
            {tab === "kit" && <SalesKitPanel snapshot={snapshot} index={evidence} finished={isFinished} />}
          </div>
        </div>
      </div>
    </main>
  );
}
