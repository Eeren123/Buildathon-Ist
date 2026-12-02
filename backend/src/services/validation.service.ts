import { EVIDENCE_REF } from "../schemas/common.schema";

/**
 * Validation Engine — independent of the LLM.
 *  - grounding: every `evidence` array must reference ids that exist in this analysis
 *  - verbatim checks: LLM-extracted strings must literally occur in the source text
 *  - numeric checks: numbers in generated copy must exist in the evidence corpus
 */

export interface GroundingReport {
  totalClaims: number;
  groundedClaims: number;
  unverifiedClaims: number;
  groundedRatio: number; // Evidence Grounding Ratio
  invalidRefs: string[];
  unverifiedPaths: string[];
}

/** Walk any JSON value and validate/clean every `{ evidence: string[] }` node in place. */
export function groundClaims<T>(value: T, knownRefs: ReadonlySet<string>): { value: T; report: GroundingReport } {
  const report: GroundingReport = { totalClaims: 0, groundedClaims: 0, unverifiedClaims: 0, groundedRatio: 1, invalidRefs: [], unverifiedPaths: [] };
  const clone = structuredClone(value);
  const visit = (node: unknown, path: string): void => {
    if (Array.isArray(node)) return node.forEach((n, i) => visit(n, `${path}[${i}]`));
    if (!node || typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    if (Array.isArray(o.evidence)) {
      report.totalClaims += 1;
      const refs = (o.evidence as unknown[]).filter((r): r is string => typeof r === "string");
      const valid = refs.filter((r) => EVIDENCE_REF.test(r) && knownRefs.has(r));
      for (const r of refs) if (!valid.includes(r)) report.invalidRefs.push(r);
      o.evidence = [...new Set(valid)];
      if (valid.length > 0) {
        report.groundedClaims += 1;
        o.validationStatus = "grounded";
      } else {
        report.unverifiedClaims += 1;
        o.validationStatus = "unverified";
        report.unverifiedPaths.push(path);
      }
    }
    for (const [k, v] of Object.entries(o)) if (k !== "evidence") visit(v, path ? `${path}.${k}` : k);
  };
  visit(clone, "");
  report.groundedRatio = report.totalClaims === 0 ? 1 : round3(report.groundedClaims / report.totalClaims);
  report.invalidRefs = [...new Set(report.invalidRefs)];
  return { value: clone, report };
}

/** Remove unverified items from arrays (claims without valid evidence are not shown as facts). */
export function dropUnverifiedArrayItems<T>(value: T): T {
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node
        .filter((n) => !(n && typeof n === "object" && (n as Record<string, unknown>).validationStatus === "unverified"))
        .map(visit);
    }
    if (!node || typeof node !== "object") return node;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) out[k] = visit(v);
    return out;
  };
  return visit(value) as T;
}

const squash = (s: string) =>
  s
    .toLocaleLowerCase("tr-TR")
    .normalize("NFKC")
    .replace(/[\s ]+/g, " ")
    .trim();

/** True if `needle` occurs (whitespace/case-insensitively) in `haystack`. */
export function isVerbatim(needle: string | null | undefined, haystack: string): boolean {
  if (!needle) return false;
  const n = squash(needle);
  return n.length > 0 && squash(haystack).includes(n);
}

/**
 * Numbers that appear in generated text but nowhere in the evidence corpus.
 * Used to flag invented specs/prices in seller copy.
 */
export function unsupportedNumbers(generated: string, corpus: string): string[] {
  const nums = (s: string) => new Set((s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((x) => x.replace(",", ".")));
  const have = nums(corpus);
  return [...nums(generated)].filter((n) => !have.has(n));
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Heuristic confidence score (0..1). It is NOT a calibrated probability; it
 * summarises evidence quality, source coverage, product match and consistency.
 */
export function confidenceScore(input: {
  identificationConfidence: number;
  fetchedSources: number;
  compatibleListings: number;
  reviewCount: number;
  groundedRatio: number;
  schemaValid: boolean;
}): { score: number; components: Record<string, number>; note: string } {
  const components = {
    productMatch: clamp(input.identificationConfidence),
    sourceCoverage: clamp(input.fetchedSources / 3),
    priceEvidence: clamp(input.compatibleListings / 2),
    reviewEvidence: clamp(input.reviewCount / 20),
    grounding: clamp(input.groundedRatio),
    schema: input.schemaValid ? 1 : 0,
  };
  const weights = { productMatch: 0.25, sourceCoverage: 0.15, priceEvidence: 0.2, reviewEvidence: 0.15, grounding: 0.2, schema: 0.05 };
  const score = Object.entries(weights).reduce((acc, [k, w]) => acc + w * components[k as keyof typeof components], 0);
  return {
    score: round3(score),
    components: Object.fromEntries(Object.entries(components).map(([k, v]) => [k, round3(v)])),
    note: "Heuristic evidence-quality score, not a calibrated probability or measured accuracy.",
  };
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
