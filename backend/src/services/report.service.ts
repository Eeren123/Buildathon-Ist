import { chromium } from "playwright-core";
import { env } from "../config/env";
import { AppError } from "../utils/errors";
import type { AnalysisView } from "./analysis-view.service";

/**
 * HTML-based reports rendered to PDF with headless Chromium (playwright-core).
 * Seller "Sales Kit". Every section lists
 * its evidence ids, and the report ends with the full source list (URL + capture time).
 */

const esc = (v: unknown): string =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const safeHref = (u: string | null | undefined): string => {
  if (!u) return "#";
  try {
    const p = new URL(u);
    return p.protocol === "https:" || p.protocol === "http:" ? esc(p.toString()) : "#";
  } catch {
    return "#";
  }
};

type Ev = (ids: unknown) => string;

/** Source trail: every evidence id (S/L/R/Q) is resolved to the page it came from and printed as a link. */
function makeEv(view: AnalysisView): Ev {
  const sources = new Map((view.sources ?? []).map((s) => [s.ref, s]));
  const listingSource = new Map((view.listings ?? []).map((l) => [l.ref, l.sourceRef]));
  const toSource = (ref: string): string | undefined =>
    ref.startsWith("S") ? ref : ref.startsWith("L") ? listingSource.get(ref) : view.evidenceSources?.[ref];
  return (ids) => {
    if (!Array.isArray(ids) || !ids.length) return "";
    const seen = new Set<string>();
    const links: string[] = [];
    for (const id of ids) {
      const src = sources.get(toSource(String(id)) ?? "");
      if (!src || seen.has(src.ref)) continue;
      seen.add(src.ref);
      links.push(`<a href="${safeHref(src.url)}">${esc(src.name)}</a>`);
    }
    return links.length ? `<span class="ev">Kaynak: ${links.join(", ")}</span>` : "";
  };
}
const money = (n: number | null | undefined, c: string | null | undefined) => (n === null || n === undefined ? "—" : `${n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${esc(c ?? "")}`);

type Item = { title?: string; detail?: string; text?: string; evidence?: string[]; question?: string; answer?: string };
const makeList = (ev: Ev) => (items: Item[] | undefined, empty = "Yeterli kanıt bulunamadı.") =>
  items && items.length
    ? `<ul>${items
        .map((i) => `<li>${i.title ? `<b>${esc(i.title)}</b> — ` : ""}${esc(i.detail ?? i.text ?? "")}${i.question ? `<b>${esc(i.question)}</b><br>${esc(i.answer)}` : ""} ${ev(i.evidence)}</li>`)
        .join("")}</ul>`
    : `<p class="muted">${esc(empty)}</p>`;

export function renderReportHtml(view: AnalysisView, opts: { coverDataUri?: string } = {}): string {
  const p = view.product;
  const m = view.marketAnalysis;
  const c = view.customerInsights;
  const d = view.decision as Record<string, unknown> | null;
  const title = "Satış Kiti";
  const ev = makeEv(view);
  const list = makeList(ev);
  const stats = m?.priceStatistics;

  const listingRows = (view.listings ?? [])
    .map(
      (l) =>
        `<tr><td>${esc(l.ref)}</td><td>${esc(l.store)}</td><td>${esc(l.title ?? "")}</td><td class="num">${money(l.price, l.currency)}</td><td>${esc(l.stockStatus)}</td><td>${esc(l.listingType)}</td><td>${esc(l.variantMatchStatus)}</td></tr>`,
    )
    .join("");

  let decisionHtml = "";
  if (d) {
    const t = d.recommendedTitle as Item | undefined;
    const desc = d.recommendedDescription as Item | undefined;
    const mk = d.marketingReview as Record<string, unknown> | null | undefined;
    const lvl: Record<string, string> = { high: "Yüksek", medium: "Orta", low: "Düşük", unknown: "Belirsiz" };
    const mkHtml = mk
      ? `<h2>Pazarlama ajanı değerlendirmesi</h2>
      <div class="card">${esc((mk.verdict as Item | undefined)?.text)} ${ev((mk.verdict as Item | undefined)?.evidence)}</div>
      <p><b>Talep:</b> ${esc(lvl[String(mk.demandLevel)] ?? "—")} — ${esc((mk.demandReason as Item | undefined)?.text)} ${ev((mk.demandReason as Item | undefined)?.evidence)}</p>
      <p><b>Rekabet:</b> ${esc(lvl[String(mk.competitionLevel)] ?? "—")} — ${esc((mk.competitionReason as Item | undefined)?.text)} ${ev((mk.competitionReason as Item | undefined)?.evidence)}</p>
      <p><b>Konumlandırma:</b> ${esc((mk.positioning as Item | undefined)?.text)} ${ev((mk.positioning as Item | undefined)?.evidence)}</p>
      <p><b>Hedef kitle:</b> ${esc((mk.targetAudience as Item | undefined)?.text)} ${ev((mk.targetAudience as Item | undefined)?.evidence)}</p>
      <h3>Öncelikli kanallar</h3>${list(mk.channels as Item[])}
      <h3>Kampanya fikirleri</h3>${list(mk.campaignIdeas as Item[])}
      <p class="muted">${esc(mk.dataLimits)}</p>`
      : "";
    decisionHtml = `${mkHtml}
      <h2>Satış Kiti</h2>
      <div class="card"><b>Önerilen başlık:</b><br>${esc(t?.text)} ${ev(t?.evidence)}</div>
      <div class="card"><b>Kısa açıklama:</b><br>${esc(desc?.text)} ${ev(desc?.evidence)}</div>
      <h3>Pazar konumu</h3><p>${esc((d.marketPosition as Item | undefined)?.text)} ${ev((d.marketPosition as Item | undefined)?.evidence)}</p>
      <h3>Rakip analizi</h3>${list((d.competitorAnalysis as { competitorRef: string; summary: string; evidence: string[] }[] | undefined)?.map((x) => ({ title: x.competitorRef, detail: x.summary, evidence: x.evidence })))}
      <h3>Satın alma engelleri</h3>${list(d.purchaseBarriers as Item[])}
      <h3>Satış fırsatları</h3>${list(d.salesOpportunities as Item[])}
      <h3>SSS cevapları</h3>${list(d.faqAnswers as Item[])}
      <h3>Ticari öneriler</h3>${list(d.commercialRecommendations as Item[])}
      <h3>İçerik stratejisi</h3>${list(d.contentStrategy as Item[])}`;
  }

  const media = view.media ?? [];
  const image = media.find((x) => x.mediaType === "image" && x.status !== "failed");
  const video = media.find((x) => x.mediaType === "video" && x.status !== "failed");
  const mediaHtml = `<h2>Medya</h2>
        ${image?.mediaUrl ? `<p><b>Kullanım sahnesi:</b> <a href="${safeHref(publicMedia(image))}">görseli aç</a>${image.fidelityFlag === "review_required" ? ' <span class="warn">(manuel kontrol önerilir)</span>' : ""}</p>${opts.coverDataUri && /^data:image\/(png|jpeg|webp);base64,/.test(opts.coverDataUri) ? `<img class="cover" src="${opts.coverDataUri}">` : ""}` : '<p class="muted">Görsel üretilemedi.</p>'}
        ${video?.mediaUrl ? `<p><b>Tanıtım videosu (${esc(video.durationSeconds)} sn):</b> <a href="${safeHref(publicMedia(video))}">${esc(publicMedia(video))}</a><br><b>Video kapak görseli:</b> yukarıdaki kullanım sahnesi.</p>` : '<p class="muted">Video üretilemedi.</p>'}`;

  const sources = (view.sources ?? [])
    .map((s) => `<li>${esc(s.ref)} — ${esc(s.name)} (${esc(s.type)}, ${esc(s.status)}${s.capturedAt ? `, ${esc(s.capturedAt)}` : ""}): <a href="${safeHref(s.url)}">${esc(s.url)}</a></li>`)
    .join("");

  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
body{font-family:Helvetica,Arial,sans-serif;color:#1c1c1c;margin:32px;font-size:12px;line-height:1.45}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;border-bottom:1px solid #ddd;padding-bottom:4px;margin-top:24px}h3{font-size:13px;margin:14px 0 4px}
table{border-collapse:collapse;width:100%;font-size:11px}td,th{border:1px solid #ddd;padding:4px;text-align:left;vertical-align:top}.num{text-align:right;white-space:nowrap}
.card{border:1px solid #ddd;border-radius:6px;padding:10px;margin:8px 0}.ev{color:#666;font-size:10px}.muted{color:#777}.warn{color:#a15c00}
.cover{max-width:320px;border-radius:6px;margin:6px 0}.meta{color:#555}
</style></head><body>
<h1>${esc(title)}</h1>
<div class="meta">${esc(p?.title ?? "")} · Analiz ${esc(view.analysisId)} · Durum: ${esc(view.status)} · ${esc(new Date().toISOString())}</div>
<h2>Ürün</h2>
<p><b>Marka:</b> ${esc(p?.brand ?? "bilinmiyor")} · <b>Model:</b> ${esc(p?.model ?? "bilinmiyor")} · <b>Varyant:</b> ${esc(p?.variant ?? "belirlenemedi")} · <b>Kategori:</b> ${esc(p?.category ?? "—")}</p>
<h2>Fiyat karşılaştırması</h2>
${stats ? `<p><b>Min:</b> ${money(stats.min, stats.currency)} · <b>Maks:</b> ${money(stats.max, stats.currency)} · <b>Ortalama:</b> ${money(stats.average, stats.currency)} · <b>Medyan:</b> ${money(stats.median, stats.currency)} · <b>Karşılaştırılan ilan:</b> ${esc(stats.count)}</p>` : '<p class="muted">Karşılaştırılabilir fiyat verisi bulunamadı.</p>'}
${m?.referencePosition ? `<p><b>Referans ilanın konumu:</b> ${esc(m.referencePosition.label)}</p>` : ""}
<table><tr><th>Ref</th><th>Mağaza</th><th>Başlık</th><th>Fiyat</th><th>Stok</th><th>Tür</th><th>Varyant</th></tr>${listingRows}</table>
<h2>Müşteri görüşleri</h2>
<p><b>İncelenen yorum:</b> ${esc(c?.reviewCount ?? 0)}</p>
<h3>En çok beğenilen</h3>${list(c?.topLiked?.map((f) => ({ title: f.feature, detail: `${f.mentions} yorumda`, evidence: f.evidence })))}
<h3>En çok şikâyet edilen</h3>${list(c?.topComplaints?.map((f) => ({ title: f.feature, detail: `${f.mentions} yorumda`, evidence: f.evidence })))}
<h3>Satın alma öncesi sorular</h3>${list(c?.synthesis?.preSaleQuestions as Item[] | undefined)}
${decisionHtml}
${mediaHtml}
<h2>Doğrulama</h2>
<p>Kanıta dayalı iddia oranı: ${esc(view.validation?.groundedRatio ?? "—")} · Güven skoru: ${esc(view.confidence?.score ?? "—")} <span class="muted">(${esc(view.confidence?.note ?? "")})</span></p>
${view.warnings?.length ? `<ul>${view.warnings.map((w) => `<li class="warn">${esc(w.message)}</li>`).join("")}</ul>` : ""}
<h2>Kaynaklar</h2><ul>${sources}</ul>
</body></html>`;
}

/** A link that works outside this server: our public URL when deployed, otherwise the provider's public file URL. */
function publicMedia(m: { mediaUrl: string | null; providerUrl?: string | null }): string | null {
  const own = absolute(m.mediaUrl);
  if (own && /^https?:\/\//.test(own)) return own;
  return m.providerUrl ?? own;
}

function absolute(u: string | null | undefined): string | null {
  if (!u) return null;
  if (/^https?:\/\//.test(u)) return u;
  return env.PUBLIC_BASE_URL ? `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}${u}` : u;
}

export async function renderPdf(html: string): Promise<Buffer> {
  let browser;
  try {
    browser = await chromium.launch({ executablePath: env.CHROMIUM_EXECUTABLE_PATH, args: ["--no-sandbox"] });
    const page = await browser.newPage();
    // Block all network access while rendering: the HTML is self-contained, remote images are optional.
    await page.route("**/*", (route) => (route.request().url().startsWith("data:") ? route.continue() : route.abort()));
    await page.setContent(html, { waitUntil: "domcontentloaded", timeout: 30_000 });
    return Buffer.from(await page.pdf({ format: "A4", printBackground: true, margin: { top: "12mm", bottom: "12mm", left: "10mm", right: "10mm" } }));
  } catch (err) {
    throw new AppError("PDF_FAILED", "PDF rendering failed.", 500, { internal: err });
  } finally {
    await browser?.close().catch(() => undefined);
  }
}
