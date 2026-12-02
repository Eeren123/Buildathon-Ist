import { useEffect, useRef, useState } from "react";
import { analysesPath, readApiResponse } from "./api.js";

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

export function AnalysisHandoff({ analysisId, productName }) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const heading = useRef(null);

  useEffect(() => heading.current?.focus(), []);

  useEffect(() => {
    const controller = new AbortController();
    let timer;

    async function refresh() {
      try {
        const response = await fetch(`${analysesPath}/${analysisId}`, { signal: controller.signal });
        const result = await readApiResponse(response);
        if (controller.signal.aborted) return;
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

  return (
    <main className="workspace">
      <a className="back-link" href="/"><span aria-hidden="true">←</span> Ürünlere dön</a>
      <div className="page-intro report-intro">
        <h1 ref={heading} tabIndex={-1}>{snapshot?.product?.title ?? productName ?? "Ürün analizi"}</h1>
      </div>
      <section className="analysis-handoff" aria-labelledby="analysis-title">
        <h2 id="analysis-title">Analiz</h2>
        <p className="analysis-status" role="status">{statusLabels[status] ?? "Analiz sürüyor"}</p>
        {!finished.has(status) && !error && <progress aria-label="Analiz ilerlemesi"
          max={100} value={typeof progress === "number" ? Math.max(0, Math.min(100, progress)) : undefined} />}
        {snapshot?.error?.message && <p className="search-message">{snapshot.error.message}</p>}
        {error && (
          <>
            <p className="search-message" role="alert">{error}</p>
            <button className="category-button" type="button" onClick={() => { setError(""); setRetry(retry + 1); }}>
              Durumu yeniden al
            </button>
          </>
        )}
      </section>
    </main>
  );
}
