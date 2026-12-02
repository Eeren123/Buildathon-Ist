import { describe, expect, it } from "vitest";
import { confidenceScore, dropUnverifiedArrayItems, groundClaims, isVerbatim, unsupportedNumbers } from "../../src/services/validation.service";

describe("groundClaims", () => {
  const known = new Set(["S1", "L1", "L2", "R1", "STAT:min_price"]);
  it("keeps valid refs, strips invented refs and marks unverified claims", () => {
    const input = {
      summary: { text: "ok", evidence: ["S1", "L99"] },
      items: [
        { title: "a", detail: "", evidence: ["R1"] },
        { title: "b", detail: "", evidence: ["R404", "https://evil"] },
        { title: "c", detail: "", evidence: [] },
      ],
      stat: { text: "min", evidence: ["STAT:min_price", "STAT:made_up"] },
    };
    const { value, report } = groundClaims(input, known);
    expect(value.summary.evidence).toEqual(["S1"]);
    expect(report).toMatchObject({ totalClaims: 5, groundedClaims: 3, unverifiedClaims: 2, groundedRatio: 0.6 });
    expect(report.invalidRefs.sort()).toEqual(["L99", "R404", "STAT:made_up", "https://evil"].sort());
    const cleaned = dropUnverifiedArrayItems(value);
    expect(cleaned.items.map((i) => i.title)).toEqual(["a"]);
    expect(input.summary.evidence).toEqual(["S1", "L99"]); // input not mutated
  });
  it("returns ratio 1 when there are no claims", () => {
    expect(groundClaims({ a: 1 }, known).report.groundedRatio).toBe(1);
  });
});

describe("verbatim + numeric checks", () => {
  it("accepts only text present in the source", () => {
    expect(isVerbatim("1.299,90 TL", "Fiyat:   1.299,90  TL kargo bedava")).toBe(true);
    expect(isVerbatim("999 TL", "Fiyat: 1.299,90 TL")).toBe(false);
    expect(isVerbatim("", "x")).toBe(false);
  });
  it("flags numbers in generated copy that are missing from the sources", () => {
    expect(unsupportedNumbers("6.1 inç ekran, 5000 mAh, 2 yıl garanti", "6,1 inç ekran 4000 mAh")).toEqual(["5000", "2"]);
    expect(unsupportedNumbers("Acme X12 128 GB", "Acme X12 128 GB siyah")).toEqual([]);
  });
});

describe("confidenceScore", () => {
  it("is a bounded heuristic with an explicit disclaimer", () => {
    const s = confidenceScore({ identificationConfidence: 0.9, fetchedSources: 3, compatibleListings: 2, reviewCount: 30, groundedRatio: 1, schemaValid: true });
    expect(s.score).toBeGreaterThan(0.9);
    expect(s.score).toBeLessThanOrEqual(1);
    expect(s.note).toMatch(/not a calibrated probability/);
    const weak = confidenceScore({ identificationConfidence: 0.3, fetchedSources: 1, compatibleListings: 0, reviewCount: 0, groundedRatio: 0.5, schemaValid: true });
    expect(weak.score).toBeLessThan(0.4);
  });
});
