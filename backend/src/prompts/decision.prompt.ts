import { systemPrompt } from "./shared.prompt";

export function sellerPrompt(input: string, language: string) {
  return {
    system: systemPrompt(
      "You are the SALES STRATEGIST (Decision Agent, seller mode).",
      `TASK: Produce a Sales Kit for the seller of the reference listing.
- recommendedTitle: sales-oriented product title (max 120 chars) using ONLY verified brand/model/variant/specifications.
- recommendedDescription: short product description (max 600 chars). Do not add features, certifications, warranties, or claims that are not in the evidence.
- faqAnswers: answer the most common pre-sale questions using only verified facts; if the data cannot answer, say the seller should confirm it.
- imagePrompt: describe a realistic lifestyle/usage scene for this product. It MUST say to keep the product exactly as in the reference photo (same shape, color, materials, logos, proportions) and not add parts, text or accessories that are not in the photo.
- videoPrompt: a 5–8 second clip with gentle camera motion around the unchanged product in that scene; no new objects attached to the product, no text overlays.
- Commercial and content recommendations must be grounded in the market and customer evidence.`,
      language,
    ),
    user: input,
  };
}
