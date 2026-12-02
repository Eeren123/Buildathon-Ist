import { describe, expect, it } from "vitest";
import { matchVariant, productFingerprint, variantSignature, type ProductIdentity } from "../../src/services/normalizer.service";

const ref: ProductIdentity = { brand: "Acme", model: "Phone X12", variant: "128 GB Siyah", category: null, title: "Acme Phone X12 128 GB Siyah", gtin: null, mpn: null, sku: null };
const cand = (title: string, extra: Partial<{ gtin: string; mpn: string; brand: string }> = {}) => ({ title, brand: extra.brand ?? null, gtin: extra.gtin ?? null, mpn: extra.mpn ?? null });

describe("variantSignature", () => {
  it("extracts storage, memory, colors, sizes", () => {
    const s = variantSignature('Acme Phone X12 1 TB 8GB RAM Mavi 6.1"');
    expect(s.storage).toEqual(["1024gb"]);
    expect(s.memory).toEqual(["8gb"]);
    expect(s.colors).toEqual(["blue"]);
    expect(s.sizes).toContain("6.1inch");
  });
  it("normalizes TB to GB", () => {
    expect(variantSignature("SSD 2048 GB").storage).toEqual(["2048gb"]);
    expect(variantSignature("Disk 10 TB").storage).toEqual(["10240gb"]);
  });
});

describe("matchVariant", () => {
  it("matches identical brand/model/variant", () => {
    expect(matchVariant(ref, cand("ACME Phone X12 128GB Black")).status).toBe("match");
  });
  it("detects storage mismatch", () => {
    const r = matchVariant(ref, cand("Acme Phone X12 256 GB Siyah"));
    expect(r.status).toBe("mismatch");
    expect(r.reason).toMatch(/storage/);
  });
  it("detects color mismatch", () => {
    expect(matchVariant(ref, cand("Acme Phone X12 128 GB Beyaz")).status).toBe("mismatch");
  });
  it("is uncertain when the listing omits the variant", () => {
    expect(matchVariant(ref, cand("Acme Phone X12")).status).toBe("uncertain");
  });
  it("is uncertain for a different model of the same brand", () => {
    expect(matchVariant(ref, cand("Acme Phone Z9 128 GB Siyah")).status).toBe("uncertain");
  });
  it("trusts GTIN over titles", () => {
    const withGtin = { ...ref, gtin: "08690000000012" };
    expect(matchVariant(withGtin, cand("totally different title", { gtin: "8690000000012" })).status).toBe("match");
    expect(matchVariant(withGtin, cand("Acme Phone X12 128 GB Siyah", { gtin: "8690000000099" })).status).toBe("mismatch");
  });
  it("matches on an exact manufacturer part number even without color in the title", () => {
    const logi: ProductIdentity = { brand: "Logitech", model: "910-006559", variant: "Siyah", category: null, title: "Logitech MX Master 3S Siyah", gtin: null, mpn: null, sku: null };
    expect(matchVariant(logi, cand("Logitech MX MASTER 3S Kablosuz Performans Mouse - 910-006559"))).toMatchObject({ status: "match" });
    expect(matchVariant(logi, cand("Logitech MX Master 3S Kablosuz Mouse")).status).toBe("uncertain");
    expect(matchVariant(logi, cand("Logitech MX Master 3S 910-006560 Beyaz")).status).toBe("mismatch");
  });
  it("builds a stable fingerprint", () => {
    expect(productFingerprint(ref)).toBe("acme|phone x12|128 gb siyah");
  });
});
