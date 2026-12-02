import { describe, expect, it } from "vitest";
import { aggregateBySource, interleaveBySource } from "../../src/agents/customer.agent";
import { adapterFor, amazonAdapter, hepsiburadaAdapter, mergeReviews, trendyolAdapter } from "../../src/services/review-harvester.service";
import { extractPage } from "../../src/services/extraction.service";
import type { ReviewRecord } from "../../src/orchestrator/types";

describe("store review adapters", () => {
  it("picks the adapter by host and builds the store's review URL", () => {
    expect(adapterFor("https://www.trendyol.com/philips/airfryer-p-14262809?boutiqueId=61")!.id).toBe("trendyol");
    expect(trendyolAdapter.reviewUrl("https://www.trendyol.com/philips/airfryer-p-14262809?boutiqueId=61")).toBe("https://www.trendyol.com/philips/airfryer-p-14262809/yorumlar");
    expect(hepsiburadaAdapter.reviewUrl("https://www.hepsiburada.com/stanley-termos-pm-HBC00006Q7YW3?x=1")).toBe("https://www.hepsiburada.com/stanley-termos-pm-HBC00006Q7YW3-yorumlari");
    expect(adapterFor("https://www.amazon.com.tr/dp/B07W5JKHFZ")!.id).toBe("amazon");
    expect(adapterFor("https://www.n11.com/urun/x")).toBeNull();
  });

  it("Trendyol: reads rate + comment, never the reviewer name", () => {
    const html = `<script>{"content":[{"id":1,"userFullName":"Ayşe Y**","rate":5,"comment":"Harika \\"ürün\\" çok iyi"},{"id":2,"userFullName":"B** K**","rate":2,"comment":"Kapak kırık geldi, mail: a@b.com"}]}</script>`;
    const r = trendyolAdapter.extract(html);
    expect(r.map((x) => [x.rating, x.text])).toEqual([
      [5, 'Harika "ürün" çok iyi'],
      [2, "Kapak kırık geldi, mail: [email]"],
    ]);
    expect(JSON.stringify(r)).not.toContain("Ayşe");
  });

  it("Hepsiburada: reads escaped embedded review JSON with its star", () => {
    const html = `<script>window.x="{\\"star\\":4,\\"customer\\":{\\"name\\":\\"Kıvanç T\\"},\\"review\\":{\\"content\\":\\"Paketleme kötüydü ama termos iyi\\",\\"x\\":1}},{\\"star\\":1,\\"review\\":{\\"content\\":\\"Ezik geldi\\",\\"x\\":1}}"</script>`;
    const r = hepsiburadaAdapter.extract(html);
    expect(r.map((x) => [x.rating, x.text])).toEqual([
      [4, "Paketleme kötüydü ama termos iyi"],
      [1, "Ezik geldi"],
    ]);
    expect(JSON.stringify(r)).not.toContain("Kıvanç");
  });

  it("Amazon: reads review cards with star class", () => {
    const html = `<div data-hook="review"><span class="a-profile-name">Eylül B.</span><i data-hook="review-star-rating" class="a-icon a-star-4"></i><div data-hook="reviewRichContentContainer">Sessiz ve rahat.</div></div>
      <div data-hook="review"><i data-hook="review-star-rating" class="a-icon a-star-1"></i><span data-hook="review-body">Tekerlek bozuldu.</span></div>`;
    expect(amazonAdapter.extract(html).map((x) => [x.rating, x.text])).toEqual([
      [4, "Sessiz ve rahat."],
      [1, "Tekerlek bozuldu."],
    ]);
  });

  it("merges without duplicates and keeps the rating of a better copy", () => {
    const page = extractPage("<html><body></body></html>");
    page.reviews.push({ text: "iyi", rating: null, hash: "h1" });
    const added = mergeReviews(page, [
      { text: "iyi", rating: 5, hash: "h1" },
      { text: "kötü", rating: 1, hash: "h2" },
    ]);
    expect(added).toBe(1);
    expect(page.reviews).toEqual([
      { text: "iyi", rating: 5, hash: "h1" },
      { text: "kötü", rating: 1, hash: "h2" },
    ]);
  });
});

describe("per-store customer voice", () => {
  const rev = (ref: string, sourceRef: string, rating: number | null): ReviewRecord => ({ ref, sourceRef, rating, text: ref, hash: ref });

  it("interleaves stores so a cap does not drop a marketplace", () => {
    const list = [rev("R1", "S1", 5), rev("R2", "S1", 5), rev("R3", "S1", 5), rev("R4", "S2", 1)];
    expect(interleaveBySource(list).map((r) => r.ref)).toEqual(["R1", "R4", "R2", "R3"]);
  });

  it("counts reviews, stars and sentiment per store", () => {
    const reviews = [rev("R1", "S1", 5), rev("R2", "S1", 4), rev("R3", "S2", 1)];
    const labels = [
      { ref: "R1", sentiment: "positive" as const, aspects: [{ category: "performance" as const, polarity: "positive" as const, feature: "hızlı pişirme" }] },
      { ref: "R2", sentiment: "positive" as const, aspects: [{ category: "performance" as const, polarity: "positive" as const, feature: "Hızlı pişirme" }] },
      { ref: "R3", sentiment: "negative" as const, aspects: [{ category: "delivery_experience" as const, polarity: "negative" as const, feature: "ezik paket" }] },
    ];
    const by = aggregateBySource(reviews, labels, { S1: "trendyol.com", S2: "hepsiburada.com" });
    expect(by[0]).toMatchObject({ store: "trendyol.com", reviewCount: 2, averageRating: 4.5, sentimentDistribution: { positive: 2, negative: 0 }, topLiked: [{ feature: "hızlı pişirme", mentions: 2 }] });
    expect(by[1]).toMatchObject({ store: "hepsiburada.com", reviewCount: 1, averageRating: 1, topComplaints: [{ feature: "ezik paket", mentions: 1 }] });
  });
});
