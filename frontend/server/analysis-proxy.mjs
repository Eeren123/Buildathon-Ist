import { classifyQuery } from "../src/search.js";
import { analysesPath, isAnalysisId } from "../src/api.js";

function apiError(status, code, message) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

async function forward(request, path, body, { backendOrigin, apiKey }, fetchUpstream) {
  if (!backendOrigin || !apiKey) {
    return apiError(503, "BACKEND_UNAVAILABLE", "Analiz servisi şu anda kullanılamıyor.");
  }

  const headers = new Headers({ Authorization: `Bearer ${apiKey}`, Accept: "application/json" });
  if (body) headers.set("Content-Type", "application/json");
  const idempotencyKey = request.headers.get("Idempotency-Key")?.trim();
  if (body && idempotencyKey) headers.set("Idempotency-Key", idempotencyKey.slice(0, 128));

  try {
    const response = await fetchUpstream(new URL(path, backendOrigin), {
      method: request.method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: request.signal,
    });

    const responseHeaders = new Headers({ "Cache-Control": "no-store" });
    for (const name of ["Content-Type", "Retry-After", "X-Request-Id"]) {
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
