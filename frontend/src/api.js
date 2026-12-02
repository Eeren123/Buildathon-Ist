export const analysesPath = "/api/v1/analyses";

const analysisIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function isAnalysisId(value) {
  return typeof value === "string" && analysisIdPattern.test(value);
}

export function analysisReadRoute(pathname) {
  if (!pathname.startsWith(`${analysesPath}/`)) return null;
  const parts = pathname.slice(analysesPath.length + 1).split("/");
  if (!isAnalysisId(parts[0])) return null;
  if (parts.length === 1) return "analysis";
  if (parts.length === 2 && parts[1] === "report") return "pdf";
  if (parts.length === 4 && parts[1] === "media" && isAnalysisId(parts[2]) && parts[3] === "content") return "media";
  return null;
}

export async function readApiResponse(response) {
  const body = await response.json().catch(() => null);

  if (!response.ok) {
    const retryAfter = response.headers.get("Retry-After");
    const waitMessage = response.status === 429 && /^\d+$/.test(retryAfter ?? "")
      ? ` ${retryAfter} saniye sonra tekrar deneyin.`
      : "";
    const error = new Error(`${body?.error?.message ?? "İşlem tamamlanamadı. Lütfen tekrar deneyin."}${waitMessage}`);
    error.code = body?.error?.code;
    throw error;
  }

  if (!body || typeof body !== "object") throw new Error("Analiz servisinden geçerli bir yanıt alınamadı.");
  return body;
}
