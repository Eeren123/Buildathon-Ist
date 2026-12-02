import { classifyQuery } from "../src/search.js";
import { analysisReadRoute, analysesPath, isAnalysisId } from "../src/api.js";

function apiError(status, code, message) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

async function forward(request, path, body, { backendOrigin, apiKey }, fetchUpstream, fileType) {
  if (!backendOrigin || !apiKey) {
    return apiError(503, "BACKEND_UNAVAILABLE", "Analiz servisi şu anda kullanılamıyor.");
  }

  const accept = { pdf: "application/pdf", media: "image/*, video/*, application/octet-stream" };
  const headers = new Headers({ Authorization: `Bearer ${apiKey}`, Accept: accept[fileType] ?? "application/json" });
  if (body) headers.set("Content-Type", "application/json");
  const idempotencyKey = request.headers.get("Idempotency-Key")?.trim();
  if (body && idempotencyKey) headers.set("Idempotency-Key", idempotencyKey.slice(0, 128));
  const range = request.headers.get("Range");
  if (fileType === "media" && range && /^bytes=(?:\d+-\d*|-\d+)$/.test(range)) headers.set("Range", range);

  try {
    const response = await fetchUpstream(new URL(path, backendOrigin), {
      method: request.method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: request.signal,
    });

    const contentType = response.headers.get("Content-Type")?.split(";")[0].toLowerCase();
    const isMedia = /^(?:image\/(?:png|jpe?g|webp|gif)|video\/(?:mp4|webm)|application\/octet-stream)$/.test(contentType ?? "");
    if (response.ok && ((fileType === "pdf" && contentType !== "application/pdf") || (fileType === "media" && !isMedia))) {
      return apiError(502, "INVALID_ASSET_RESPONSE", "Dosya beklenen biçimde alınamadı.");
    }

    const responseHeaders = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    const names = ["Content-Type", "Retry-After", "X-Request-Id"];
    if (fileType) names.push("Content-Disposition", "Accept-Ranges", "Content-Range");
    for (const name of names) {
      const value = response.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }

    return new Response(response.body, { status: response.status, headers: responseHeaders });
  } catch {
    return apiError(503, "BACKEND_UNAVAILABLE", "Analiz servisine ulaşılamadı. Lütfen tekrar deneyin.");
  }
}

export async function startAnalysis(request, config, fetchUpstream = fetch) {
  let data;
  try {
    data = await request.json();
  } catch {
    return apiError(400, "INVALID_REQUEST", "Analiz isteği okunamadı.");
  }

  const product = typeof data?.productUrl === "string" && classifyQuery(data.productUrl);
  if (product?.kind !== "url" || product.value.length > 2048) {
    return apiError(400, "INVALID_URL", "Geçerli bir ürün linki girin.");
  }

  const body = { productUrl: product.value, role: "seller", language: "tr", currency: "TRY" };
  return forward(request, analysesPath, body, config, fetchUpstream);
}

export function getAnalysis(request, analysisId, config, fetchUpstream = fetch) {
  if (!isAnalysisId(analysisId)) return apiError(404, "ANALYSIS_NOT_FOUND", "Analiz bulunamadı.");
  return forward(request, `${analysesPath}/${analysisId}`, undefined, config, fetchUpstream);
}

export function getAnalysisFile(request, pathname, config, fetchUpstream = fetch) {
  const fileType = analysisReadRoute(pathname);
  if (fileType !== "pdf" && fileType !== "media") return apiError(404, "ASSET_NOT_FOUND", "Dosya bulunamadı.");
  return forward(request, pathname, undefined, config, fetchUpstream, fileType);
}
