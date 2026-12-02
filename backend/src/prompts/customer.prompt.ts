import { ASPECT_CATEGORIES } from "../schemas/common.schema";
import { fence, systemPrompt } from "./shared.prompt";

export function reviewBatchPrompt(reviewsJson: string, productName: string, language: string) {
  return {
    system: systemPrompt(
      "You are the CUSTOMER VOICE module. You classify customer reviews.",
      `TASK: For EVERY review in the batch return exactly one entry with the same ref.
- sentiment: positive | negative | neutral | mixed (overall tone of the review).
- aspects: each specific feature or problem the customer mentions, with category from [${ASPECT_CATEGORIES.join(", ")}], polarity, and a short normalized feature phrase (same wording for the same feature across reviews).
- Do not classify by star rating alone; read the text. Return [] aspects if no specific aspect is mentioned.`,
      language,
    ),
    user: `Product: ${productName}\n\n${fence("customer_reviews", reviewsJson)}`,
  };
}

export function customerSynthesisPrompt(input: string, language: string) {
  return {
    system: systemPrompt(
      "You are the CUSTOMER VOICE module. You synthesize classified customer feedback.",
      `TASK: Using ONLY the aggregated counts (computed by the backend) and the cited reviews/questions:
- likedFeatures: top features customers like, ordered by the backend mention counts (max 5).
- complaints: top complained-about issues, ordered by counts (max 5).
- recurringProblems: problems mentioned by 2+ distinct reviews only.
- purchaseBarriers: reasons customers hesitate or would not buy (from negative reviews and questions).
- preSaleQuestions: what people ask before buying (from Q<n> questions; empty if none).
- customerExpectations: what customers expect from this product.
- storeComparison: 2-4 observations comparing the marketplaces in byStore (store-wide rating totals/averages/star counts when present — these cover ALL ratings on that store, while reviewTextsAnalyzed is the sample whose text was read; review volume, average stars, sentiment split, store-specific complaints such as packaging/delivery vs. product issues). Name the store in each text. Only compare stores that have reviews; if there is a single store, return one item saying so.
- overallSummary: an overall verdict on the product in 4-5 short, plain sentences for a SELLER about to launch it: overall customer satisfaction, what the market praises most, what it complains about, the main risk, and what to emphasize or fix. No lists, no ids inside the text.
Cite R<n>/Q<n> ids for every item. Do not state counts that are not in the input.`,
      language,
    ),
    user: input,
  };
}
