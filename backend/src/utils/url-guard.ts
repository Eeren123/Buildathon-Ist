import { lookup } from "node:dns/promises";
import net from "node:net";
import { env } from "../config/env";
import { AppError } from "./errors";

/**
 * SSRF protection for user-supplied URLs.
 *
 * Pages are fetched through Scrape.do (never directly from this server), but
 * the URL is still validated so that (a) we never forward internal addresses,
 * (b) the product image URL later handed to fal.ai / downloaded by us is safe,
 * and (c) obviously abusive targets are rejected before spending credits.
 */

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".intranet", ".lan", ".home.arpa", ".corp"];

/** True if the IP literal is loopback, private, link-local, CGNAT, multicast, reserved, etc. */
export function isPrivateIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split(".").map(Number);
    const [a = 0, b = 0] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 192 && b === 0 && parts[2] === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast + reserved + broadcast
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::" || lower === "::1") return true;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[1]) return isPrivateIp(mapped[1]);
    if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true; // unique local fc00::/7
    if (/^fe[89ab][0-9a-f]:/.test(lower)) return true; // link-local fe80::/10
    if (lower.startsWith("ff")) return true; // multicast
    return false;
  }
  return true; // not an IP: callers must not pass hostnames here
}

function hostMatches(host: string, pattern: string): boolean {
  const p = pattern.trim().toLowerCase();
  if (!p) return false;
  return host === p || host.endsWith(`.${p}`);
}

export interface UrlGuardOptions {
  allowlist?: string[];
  denylist?: string[];
  resolveDns?: boolean;
  resolver?: (host: string) => Promise<{ address: string }[]>;
}

export async function assertSafePublicUrl(raw: string, opts: UrlGuardOptions = {}): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new AppError("INVALID_URL", "The product URL is not a valid absolute URL.", 400);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AppError("INVALID_URL", "Only http and https URLs are supported.", 400);
  }
  if (url.username || url.password) {
    throw new AppError("URL_NOT_ALLOWED", "URLs with embedded credentials are not allowed.", 400);
  }
  if (url.port && !["80", "443", ""].includes(url.port)) {
    throw new AppError("URL_NOT_ALLOWED", "Only standard web ports (80/443) are allowed.", 400);
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s)) || !host.includes(".") && !net.isIP(host)) {
    throw new AppError("URL_NOT_ALLOWED", "This host is not allowed.", 400);
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    throw new AppError("URL_NOT_ALLOWED", "Private or internal network addresses are not allowed.", 400);
  }
  if (opts.denylist?.some((d) => hostMatches(host, d))) {
    throw new AppError("URL_NOT_ALLOWED", "This domain is on the deny list.", 400);
  }
  const allow = opts.allowlist?.filter((a) => a.trim() !== "") ?? [];
  if (allow.length > 0 && !allow.some((a) => hostMatches(host, a))) {
    throw new AppError("URL_NOT_ALLOWED", "This domain is not on the allow list.", 400);
  }
  if ((opts.resolveDns ?? (opts.resolver ? true : env.URL_RESOLVE_DNS)) && !net.isIP(host)) {
    const resolver = opts.resolver ?? ((h: string) => lookup(h, { all: true }));
    let addrs: { address: string }[];
    try {
      addrs = await resolver(host);
    } catch {
      throw new AppError("INVALID_URL", "The product URL's host could not be resolved.", 400);
    }
    if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) {
      throw new AppError("URL_NOT_ALLOWED", "The host resolves to a private or internal address.", 400);
    }
  }
  url.hash = "";
  return url;
}

export function parseList(csv: string): string[] {
  return csv
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "unknown";
  }
}
