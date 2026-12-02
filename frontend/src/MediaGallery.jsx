import { useState } from "react";
import { getGallery } from "./product-detail.js";

export function MediaGallery({ snapshot, tab, productName, finished }) {
  const [selection, setSelection] = useState(null);
  const [failedUrl, setFailedUrl] = useState(null);
  const gallery = getGallery(snapshot);
  const preferred = tab === "kit"
    ? gallery.find((item) => item.id === "image" && !item.reviewRequired)
    : gallery.find((item) => item.id === "original");
  // If the store blocks hotlinking its photo, fall back to the generated scene instead of a broken frame.
  const usable = (item) => item && item.url !== failedUrl;
  const chosen = gallery.find((item) => selection?.tab === tab && selection.id === item.id);
  const selected = chosen ?? (usable(preferred) ? preferred : gallery.find((item) => item.id === "image" && usable(item))) ?? preferred ?? gallery[0];
  const video = gallery.find((item) => item.id === "video");
  const mediaFailed = snapshot?.stages?.generating_media === "failed" ||
    snapshot?.media?.some((item) => item.mediaType === "video" && item.status === "failed");

  return (
    <aside className="detail-gallery" aria-label="Ürün galerisi">
      <div className="gallery-frame">
        {selected && selected.url !== failedUrl ? (
          selected.id === "video" ? (
            <video key={selected.url} controls playsInline preload="metadata" src={selected.url} poster={selected.poster}
              aria-label={`${productName} videosu`} onError={() => setFailedUrl(selected.url)} />
          ) : (
            <img key={selected.url} src={selected.url} alt={`${productName} · ${selected.label}`}
              referrerPolicy="no-referrer" onError={() => setFailedUrl(selected.url)} />
          )
        ) : (
          <div className="gallery-placeholder">
            <span className="gallery-placeholder-icon" aria-hidden="true"></span>
            {selected ? "Dosya açılamadı" : finished ? "Ürün görseli bulunamadı" : "Ürün görseli bekleniyor"}
          </div>
        )}
      </div>
      {gallery.length > 0 && (
        <div className="media-options" role="group" aria-label="Galeri öğesi">
          {gallery.map((item) => (
            <button key={item.id} className="media-option" type="button" aria-pressed={selected?.id === item.id}
              onClick={() => setSelection({ tab, id: item.id })}>{item.label}</button>
          ))}
        </div>
      )}
      {(tab === "kit" || snapshot?.stages?.generating_media === "running") && (
        <p className="gallery-status">
          {video
            ? `Video hazır${Number.isFinite(video.durationSeconds) ? ` · ${video.durationSeconds} sn` : ""}`
            : mediaFailed || finished ? "Video hazır olmadı"
              : snapshot?.stages?.generating_media === "running" ? "Video hazırlanıyor" : "Video sırası bekleniyor"}
        </p>
      )}
      {selected?.reviewRequired && <p className="media-review">Bu medya için manuel ürün kontrolü önerilir.</p>}
    </aside>
  );
}
