import { analysisReadRoute } from "./api.js";

export function publicUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** Prefer the provider's public file (fal CDN): no proxy hop, no function response-size limits. */
function assetUrl(asset) {
  return publicUrl(asset?.providerUrl) ?? mediaUrl(asset?.mediaUrl);
}

function mediaUrl(value) {
  if (typeof value === "string" && analysisReadRoute(value) === "media") return value;
  return publicUrl(value);
}

export function formatPrice(amount, currency) {
  if (!Number.isFinite(amount) || !/^[A-Z]{3}$/.test(currency ?? "")) return "—";
  return new Intl.NumberFormat("tr-TR", { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
}

export function getSuggestedPrice(snapshot) {
  const currency = snapshot?.marketAnalysis?.currency ?? snapshot?.marketAnalysis?.priceStatistics?.currency ?? snapshot?.currency;
  if (!currency) return null;

  const offers = (snapshot?.listings ?? []).filter((offer) =>
    offer.listingType === "same_product" && offer.variantMatchStatus === "match" &&
    offer.stockStatus === "in_stock" && offer.currency === currency && Number.isFinite(offer.price) && offer.price > 0
  );
  if (!offers.length) return null;

  const prices = offers.map((offer) => offer.price).sort((a, b) => a - b);
  const middle = Math.floor(prices.length / 2);
  const price = prices.length % 2 === 0 ? (prices[middle - 1] + prices[middle]) / 2 : prices[middle];
  return { price, currency, evidence: offers.map((offer) => offer.ref) };
}

export function buildEvidenceIndex(snapshot) {
  const index = new Map();
  for (const source of snapshot?.sources ?? []) {
    const url = publicUrl(source.url);
    if (url) index.set(source.ref, { label: source.name || "Kaynak", url });
  }

  for (const listing of snapshot?.listings ?? []) {
    const source = index.get(listing.sourceRef);
    const url = publicUrl(listing.url);
    if (url) index.set(listing.ref, { label: listing.store || source?.label || "Kaynak", url });
    else if (source) index.set(listing.ref, source);
  }

  for (const [ref, sourceRef] of Object.entries(snapshot?.evidenceSources ?? {})) {
    if (/^[RQ]\d+$/.test(ref) && index.has(sourceRef)) index.set(ref, index.get(sourceRef));
  }
  return index;
}

export function resolveEvidence(references = [], index) {
  const resolved = new Map();
  const unresolved = new Set();
  for (const ref of references) {
    const source = index.get(ref);
    if (source) resolved.set(source.url, source);
    else if (typeof ref === "string" && !ref.startsWith("STAT:")) unresolved.add(ref);
  }

  return { sources: [...resolved.values()], unresolved: [...unresolved] };
}

export function getGallery(snapshot) {
  const original = publicUrl(snapshot?.product?.imageUrl);
  const media = snapshot?.media ?? [];
  const getReady = (type) => media.find((asset) =>
    asset.mediaType === type && ["completed", "reused"].includes(asset.status) && assetUrl(asset)
  );
  const image = getReady("image");
  const video = getReady("video");
  const gallery = [];

  if (original) gallery.push({ id: "original", label: "Orijinal", url: original });
  if (image) gallery.push({
    id: "image",
    label: "Kullanım görseli",
    url: assetUrl(image),
    reviewRequired: image.fidelityFlag === "review_required",
  });
  if (video) gallery.push({
    id: "video",
    label: "Video",
    url: assetUrl(video),
    poster: mediaUrl(video.thumbnailUrl) ?? (image && image.fidelityFlag !== "review_required" ? assetUrl(image) : original) ?? undefined,
    reviewRequired: video.fidelityFlag === "review_required",
    durationSeconds: video.durationSeconds,
  });
  return gallery;
}
