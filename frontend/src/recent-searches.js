import { isAnalysisId } from "./api.js";
import { publicUrl } from "./product-detail.js";

const storageKey = "contextio.recent-analyses.v1";
const historyLimit = 10;

export function readRecentSearches(storage) {
  try {
    const entries = JSON.parse((storage ?? globalThis.localStorage).getItem(storageKey));
    return Array.isArray(entries) ? entries.filter((entry) => isAnalysisId(entry?.analysisId)) : [];
  } catch {
    return [];
  }
}

function save(entries, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(storageKey, JSON.stringify(entries));
  } catch {
    // Browsers can disable storage. The analysis is still available at its report URL.
  }
}

export function rememberSearch({ analysisId, productUrl, product, status }, storage) {
  const url = publicUrl(productUrl);
  if (!isAnalysisId(analysisId) || !url) return;

  const entries = readRecentSearches(storage);
  if (entries.some((entry) => entry.analysisId === analysisId)) return;

  const hostname = new URL(url).hostname.replace(/^www\./, "");
  const entry = {
    analysisId,
    title: product?.name ?? hostname,
    variant: product?.variant,
    category: product?.category,
    store: product?.store ?? hostname,
    searchedAt: Date.now(),
    status,
    offers: [],
    offerCount: 0,
  };
  save([entry, ...entries].slice(0, historyLimit), storage);
}

export function updateSearchFromReport(analysisId, snapshot, storage) {
  if (snapshot.analysisId && snapshot.analysisId !== analysisId) return;

  const entries = readRecentSearches(storage);
  const index = entries.findIndex((entry) => entry.analysisId === analysisId);
  if (index < 0) return;

  const entry = entries[index];
  const { product, marketAnalysis, listings, status, customerInsights } = snapshot;
  const reviewCount = customerInsights?.reviewCount;
  let { offers, offerCount } = entry;
  if (Array.isArray(listings)) {
    const comparable = listings.filter((offer) =>
      offer?.listingType === "same_product" && offer.variantMatchStatus === "match" &&
      ["in_stock", "limited"].includes(offer.stockStatus) && typeof offer.store === "string" && offer.store.trim() &&
      /^[A-Z]{3}$/.test(offer.currency ?? "") && Number.isFinite(offer.price) && offer.price > 0
    );
    const currency = marketAnalysis?.currency ?? marketAnalysis?.priceStatistics?.currency ?? snapshot.currency ?? comparable[0]?.currency;
    const prices = comparable.filter((offer) => offer.currency === currency).sort((a, b) => a.price - b.price);
    offerCount = prices.length;
    offers = prices.slice(0, 3).map(({ store, price, currency: offerCurrency, stockStatus }) => ({
      store, price, currency: offerCurrency, stockStatus,
    }));
  }

  const updated = {
    ...entry,
    title: product?.title || entry.title,
    variant: product?.variant || entry.variant,
    imageUrl: publicUrl(product?.imageUrl) ?? entry.imageUrl,
    status: status ?? entry.status,
    offers,
    offerCount,
    reviewCount: Number.isSafeInteger(reviewCount) && reviewCount >= 0 ? reviewCount : entry.reviewCount,
  };
  if (JSON.stringify(updated) === JSON.stringify(entry)) return;

  entries[index] = updated;
  save(entries, storage);
}
