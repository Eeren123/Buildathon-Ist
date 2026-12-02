import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { analysisReadRoute, analysesPath } from "../src/api.js";
import { getAnalysis, getAnalysisFile, startAnalysis } from "./analysis-proxy.mjs";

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
    const readRoute = incoming.method === "GET" ? analysisReadRoute(pathname) : null;
    if (!createsAnalysis && !readRoute) return next();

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
      if (typeof incoming.headers.range === "string") headers.set("Range", incoming.headers.range);
      const request = new Request(`http://localhost${pathname}`, {
        method: incoming.method,
        headers,
        body,
        signal: abort.signal,
      });
      let response;
      if (createsAnalysis) response = await startAnalysis(request, config);
      else if (readRoute === "analysis") response = await getAnalysis(request, pathname.slice(analysesPath.length + 1), config);
      else response = await getAnalysisFile(request, pathname, config);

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
