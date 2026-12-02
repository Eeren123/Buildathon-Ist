import { useEffect, useState } from "react";
import { isAnalysisId } from "./api.js";
import { ProductFinder } from "./ProductFinder.jsx";
import { AnalysisHandoff } from "./AnalysisHandoff.jsx";

function currentReport() {
  const analysisId = window.location.pathname.match(/^\/rapor\/([^/]+)\/?$/)?.[1];
  if (!isAnalysisId(analysisId)) return null;
  return { analysisId, productName: window.history.state?.productName };
}

export function App() {
  const [report, setReport] = useState(currentReport);

  useEffect(() => {
    const syncReport = () => setReport(currentReport());
    window.addEventListener("popstate", syncReport);
    return () => window.removeEventListener("popstate", syncReport);
  }, []);

  function openReport(analysisId, productName) {
    window.history.pushState({ productName }, "", `/rapor/${analysisId}`);
    window.scrollTo(0, 0);
    setReport({ analysisId, productName });
  }

  return (
    <>
      <header className="site-header">
        <div className="site-header-inner">
          <a className="wordmark" href="/" aria-label="Context.io ana ekran">
            <span className="wordmark-icon" aria-hidden="true"><i></i><i></i><i></i></span>
            Context<span className="wordmark-dot">.</span>io
          </a>
        </div>
      </header>
      {report ? <AnalysisHandoff key={report.analysisId} {...report} /> : <ProductFinder onAnalysisStarted={openReport} />}
    </>
  );
}
