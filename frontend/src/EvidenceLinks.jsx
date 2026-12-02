import { resolveEvidence } from "./product-detail.js";

/** Source trail for an insight. `compact` renders small ↗ badges instead of a text line (less reading, same links). */
export function EvidenceLinks({ references, index, compact = false }) {
  const { sources, unresolved } = resolveEvidence(references, index);

  if (compact) {
    return (
      <span className="evidence-compact">
        {sources.map(({ label, url }) => (
          <a key={url} href={url} target="_blank" rel="noreferrer" title={`Kaynak: ${label}`} aria-label={`Kaynak: ${label}`}>↗</a>
        ))}
      </span>
    );
  }
  return (
    <div className="evidence-links">
      {sources.map(({ label, url }) => <a key={url} href={url} target="_blank" rel="noreferrer">{label}</a>)}
      {(!sources.length || unresolved.length > 0) && <span className="evidence-missing">Kaynak bağlantısı eksik</span>}
    </div>
  );
}
