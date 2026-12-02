// Vercel function: forwards the browser's analysis calls to the backend with the API key added
// server-side (the key never reaches the browser). Routes come from vercel.json rewrites (?p=<rest of path>).
import { analysesPath } from "../src/api.js";
import { getAnalysis, getAnalysisFile, startAnalysis } from "../server/analysis-proxy.mjs";

export const config = { maxDuration: 60 };

const settings = () => ({ backendOrigin: process.env.BACKEND_ORIGIN, apiKey: process.env.BACKEND_API_KEY });

function targetPath(request) {
  const rest = new URL(request.url).searchParams.get("p") ?? "";
  if (!/^[0-9a-zA-Z/_-]*$/.test(rest)) return null;
  return rest ? `${analysesPath}/${rest.replace(/^\/+|\/+$/g, "")}` : analysesPath;
}

const notFound = () => Response.json({ error: { code: "NOT_FOUND", message: "Bulunamadı." } }, { status: 404 });

export async function POST(request) {
  if (targetPath(request) !== analysesPath) return notFound();
  return startAnalysis(request, settings());
}

export async function GET(request) {
  const path = targetPath(request);
  if (!path || path === analysesPath) return notFound();
  const rest = path.slice(analysesPath.length + 1);
  if (!rest.includes("/")) return getAnalysis(request, rest, settings());
  return getAnalysisFile(request, path, settings());
}
