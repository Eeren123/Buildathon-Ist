import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { analysesPath, isAnalysisId } from "../src/api.js";
import { getAnalysis, startAnalysis } from "./analysis-proxy.mjs";

const maxBodyBytes = 16 * 1024;

async function readBody(request) {
  const chunks = [];
  let bytes = 0;

  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) {
      request.resume();
      return null;
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

function sendError(response, status, code, message) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify({ error: { code, message } }));
}

export function createAnalysisMiddleware(config) {
  return async (incoming, outgoing, next) => {
    const pathname = incoming.url?.split("?")[0] ?? "";
    const createsAnalysis = pathname === analysesPath && incoming.method === "POST";
    const analysisId = pathname.startsWith(`${analysesPath}/`) ? pathname.slice(analysesPath.length + 1) : "";
    const readsAnalysis = isAnalysisId(analysisId) && incoming.method === "GET";
    if (!createsAnalysis && !readsAnalysis) return next();

    const abort = new AbortController();
    outgoing.once("close", () => abort.abort());

    try {
      const body = createsAnalysis ? await readBody(incoming) : undefined;
      if (body === null) {
        sendError(outgoing, 413, "REQUEST_TOO_LARGE", "Analiz isteği çok büyük.");
        return;
      }

      const headers = new Headers();
      const idempotencyKey = incoming.headers["idempotency-key"];
      if (typeof idempotencyKey === "string") headers.set("Idempotency-Key", idempotencyKey);
      const request = new Request(`http://localhost${pathname}`, {
        method: incoming.method,
        headers,
        body,
        signal: abort.signal,
      });
      const response = createsAnalysis ? await startAnalysis(request, config) : await getAnalysis(request, analysisId, config);

      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing);
      else outgoing.end();
    } catch {
      if (outgoing.destroyed) return;
      if (outgoing.headersSent) outgoing.destroy();
      else sendError(outgoing, 503, "BACKEND_UNAVAILABLE", "Analiz servisine ulaşılamadı.");
    }
  };
}
