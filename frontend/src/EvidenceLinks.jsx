import { resolveEvidence } from "./product-detail.js";

export function EvidenceLinks({ references, index }) {
  const { sources, unresolved } = resolveEvidence(references, index);

  return (
    <div className="evidence-links">
      {sources.map(({ label, url }) => <a key={url} href={url} target="_blank" rel="noreferrer">{label}</a>)}
      {(!sources.length || unresolved.length > 0) && <span className="evidence-missing">Kaynak bağlantısı eksik</span>}
    </div>
  );
}
