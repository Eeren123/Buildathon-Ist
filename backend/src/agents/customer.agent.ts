import { env } from "../config/env";
import { customerSynthesisPrompt, reviewBatchPrompt } from "../prompts/customer.prompt";
import { fence } from "../prompts/shared.prompt";
import type { AspectCategory, Sentiment } from "../schemas/common.schema";
import { customerSynthesis, reviewBatchClassification, type CustomerSynthesis } from "../schemas/customer.schema";
import type { AgentContext, QuestionRecord, ReviewRecord } from "../orchestrator/types";
import { AppError } from "../utils/errors";
import { mapWithConcurrency } from "../utils/retry";

/**
 * Customer Voice. Wiro classifies reviews in bounded batches (sentiment + aspects);
 * the backend counts and ranks; Wiro then writes the narrative over those counts.
 */

export interface ReviewLabel {
  ref: string;
  sentiment: Sentiment;
  aspects: { category: AspectCategory; polarity: "positive" | "negative" | "neutral"; feature: string }[];
}

export interface FeatureAggregate {
  feature: string;
  category: AspectCategory;
  polarity: "positive" | "negative";
  mentions: number; // distinct reviews
  evidence: string[];
}

export interface CustomerAggregates {
  reviewCount: number;
  classifiedCount: number;
  sentimentDistribution: Record<Sentiment, number>;
  categoryCounts: Record<string, { positive: number; negative: number; neutral: number }>;
  topLiked: FeatureAggregate[];
  topComplaints: FeatureAggregate[];
  recurringProblems: FeatureAggregate[];
  likedRanked: FeatureAggregate[]; // full ranking (max 20)
  complaintsRanked: FeatureAggregate[];
  questionCount: number;
  /** Per-store breakdown (backend counts): which marketplace said what. */
  bySource?: SourceVoice[];
  /** Sentiment label per review ref (for showing each review with its store). */
  reviewSentiment?: Record<string, Sentiment>;
}

export interface SourceVoice {
  sourceRef: string;
  store: string;
  reviewCount: number;
  ratedCount: number;
  averageRating: number | null;
  sentimentDistribution: Record<Sentiment, number>;
  topLiked: { feature: string; mentions: number }[];
  topComplaints: { feature: string; mentions: number }[];
  /** Store-wide figures over ALL ratings on that store (null when the store does not publish them). */
  storeTotalRatings: number | null;
  storeAverageRating: number | null;
  storeStarCounts: Record<"1" | "2" | "3" | "4" | "5", number> | null;
}

export type StoreSummaries = Record<string, { totalRatings: number | null; averageRating: number | null; starCounts: Record<"1" | "2" | "3" | "4" | "5", number> | null }>;

export interface CustomerAnalysis {
  aggregates: CustomerAggregates;
  labels: ReviewLabel[];
  synthesis: CustomerSynthesis | null;
  notes: string[];
}

/** Round-robin across stores so the analysis cap never lets one marketplace drown out the others. */
export function interleaveBySource(reviews: ReviewRecord[]): ReviewRecord[] {
  const queues = new Map<string, ReviewRecord[]>();
  for (const r of reviews) queues.set(r.sourceRef, [...(queues.get(r.sourceRef) ?? []), r]);
  const out: ReviewRecord[] = [];
  const lists = [...queues.values()];
  for (let i = 0; out.length < reviews.length; i++) for (const l of lists) if (l[i]) out.push(l[i]!);
  return out;
}

const normFeature = (s: string) => s.toLocaleLowerCase("tr-TR").replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();

export function aggregateLabels(labels: ReviewLabel[], reviewCount: number, questionCount: number): CustomerAggregates {
  const sentimentDistribution: Record<Sentiment, number> = { positive: 0, negative: 0, neutral: 0, mixed: 0 };
  const categoryCounts: CustomerAggregates["categoryCounts"] = {};
  const features = new Map<string, FeatureAggregate>();
  for (const l of labels) {
    sentimentDistribution[l.sentiment] += 1;
    const seenInReview = new Set<string>();
    for (const a of l.aspects) {
      const c = (categoryCounts[a.category] ??= { positive: 0, negative: 0, neutral: 0 });
      c[a.polarity] += 1;
      if (a.polarity === "neutral") continue;
      const key = `${a.polarity}|${a.category}|${normFeature(a.feature)}`;
      if (seenInReview.has(key)) continue;
      seenInReview.add(key);
      const f = features.get(key) ?? { feature: a.feature.trim(), category: a.category, polarity: a.polarity, mentions: 0, evidence: [] };
      f.mentions += 1;
      f.evidence.push(l.ref);
      features.set(key, f);
    }
  }
  const rank = (p: "positive" | "negative") =>
    [...features.values()].filter((f) => f.polarity === p).sort((a, b) => b.mentions - a.mentions || a.feature.localeCompare(b.feature));
  return {
    reviewCount,
    classifiedCount: labels.length,
    sentimentDistribution,
    categoryCounts,
    topLiked: rank("positive").slice(0, 3),
    topComplaints: rank("negative").slice(0, 3),
    recurringProblems: rank("negative").filter((f) => f.mentions >= 2),
    likedRanked: rank("positive").slice(0, 20),
    complaintsRanked: rank("negative").slice(0, 20),
    questionCount,
  };
}

/** Per-store counts: review volume, star average, sentiment split and the store's own top features. */
export function aggregateBySource(reviews: ReviewRecord[], labels: ReviewLabel[], storeNames: Record<string, string>, summaries: StoreSummaries = {}): SourceVoice[] {
  const byRef = new Map(labels.map((l) => [l.ref, l]));
  const groups = new Map<string, ReviewRecord[]>();
  for (const r of reviews) groups.set(r.sourceRef, [...(groups.get(r.sourceRef) ?? []), r]);
  return [...groups.entries()]
    .map(([sourceRef, list]) => {
      const rated = list.map((r) => r.rating).filter((x): x is number => typeof x === "number" && x >= 1 && x <= 5);
      const storeLabels = list.map((r) => byRef.get(r.ref)).filter((l): l is ReviewLabel => Boolean(l));
      const agg = aggregateLabels(storeLabels, list.length, 0);
      const pick = (f: FeatureAggregate[]) => f.slice(0, 3).map((x) => ({ feature: x.feature, mentions: x.mentions }));
      return {
        sourceRef,
        store: storeNames[sourceRef] ?? sourceRef,
        reviewCount: list.length,
        ratedCount: rated.length,
        averageRating: rated.length ? Math.round((rated.reduce((a, b) => a + b, 0) / rated.length) * 100) / 100 : null,
        sentimentDistribution: agg.sentimentDistribution,
        topLiked: pick(agg.likedRanked),
        topComplaints: pick(agg.complaintsRanked),
        storeTotalRatings: summaries[sourceRef]?.totalRatings ?? null,
        storeAverageRating: summaries[sourceRef]?.averageRating ?? null,
        storeStarCounts: summaries[sourceRef]?.starCounts ?? null,
      };
    })
    .sort((a, b) => b.reviewCount - a.reviewCount);
}

export async function runCustomerAgent(
  ctx: AgentContext,
  productName: string,
  reviews: ReviewRecord[],
  questions: QuestionRecord[],
  storeNames: Record<string, string> = {},
  storeSummaries: StoreSummaries = {},
): Promise<CustomerAnalysis> {
  const notes: string[] = [];
  const analyzed = interleaveBySource(reviews).slice(0, env.MAX_REVIEWS_ANALYZED);
  if (reviews.length > analyzed.length) notes.push(`Analyzed the first ${analyzed.length} of ${reviews.length} reviews (configured cap).`);
  if (analyzed.length === 0 && questions.length === 0) {
    notes.push("No customer reviews or questions could be collected from the sources.");
    return { aggregates: aggregateLabels([], 0, 0), labels: [], synthesis: null, notes };
  }

  // 1) Batch classification (bounded parallelism).
  const batches: ReviewRecord[][] = [];
  for (let i = 0; i < analyzed.length; i += env.REVIEW_BATCH_SIZE) batches.push(analyzed.slice(i, i + env.REVIEW_BATCH_SIZE));
  const known = new Set(analyzed.map((r) => r.ref));
  const results = await mapWithConcurrency(batches, 3, async (batch) => {
    const prompt = reviewBatchPrompt(JSON.stringify(batch.map((r) => ({ ref: r.ref, rating: r.rating, text: r.text }))), productName, ctx.language);
    try {
      const { data } = await ctx.llm.generateJson({
        agentName: "customer_voice",
        model: env.WIRO_MODEL_CUSTOMER,
        system: prompt.system,
        user: prompt.user,
        schema: reviewBatchClassification,
        schemaName: "review_batch",
        onUsage: (u) => ctx.usage.llm(u),
      });
      return data.reviews.filter((r) => known.has(r.ref));
    } catch {
      notes.push(`A batch of ${batch.length} reviews could not be classified.`);
      return [] as ReviewLabel[];
    }
  });
  const byRef = new Map<string, ReviewLabel>();
  for (const l of results.flat()) if (!byRef.has(l.ref)) byRef.set(l.ref, l);
  const labels = [...byRef.values()];
  const aggregates = aggregateLabels(labels, analyzed.length, questions.length);
  aggregates.bySource = aggregateBySource(analyzed, labels, storeNames, storeSummaries);
  aggregates.reviewSentiment = Object.fromEntries(labels.map((l) => [l.ref, l.sentiment]));
  if (analyzed.length > 0 && labels.length === 0) {
    // Nothing could be classified: this module failed (other modules keep their results).
    throw new AppError("LLM_FAILED", "Review classification failed for all batches.", 502);
  }

  // 2) Synthesis over backend counts.
  const payload = {
    productName,
    reviewCount: aggregates.reviewCount,
    sentimentDistribution: aggregates.sentimentDistribution,
    likedFeaturesByMentions: aggregates.likedRanked.slice(0, 8),
    complaintsByMentions: aggregates.complaintsRanked.slice(0, 8),
    recurringProblems: aggregates.recurringProblems,
    byStore: aggregates.bySource.map((b) => ({
      store: b.store,
      reviewTextsAnalyzed: b.reviewCount,
      averageRatingOfAnalyzedTexts: b.averageRating,
      storeTotalRatings: b.storeTotalRatings,
      storeAverageRating: b.storeAverageRating,
      storeStarCounts: b.storeStarCounts,
      sentimentDistribution: b.sentimentDistribution,
      topLiked: b.topLiked,
      topComplaints: b.topComplaints,
      sampleReviews: analyzed.filter((r) => r.sourceRef === b.sourceRef).slice(0, 6).map((r) => ({ ref: r.ref, rating: r.rating, text: r.text.slice(0, 240) })),
    })),
    negativeReviewSamples: analyzed.filter((r) => byRef.get(r.ref)?.sentiment === "negative" || byRef.get(r.ref)?.sentiment === "mixed").slice(0, 15).map((r) => ({ ref: r.ref, text: r.text.slice(0, 400) })),
    questions: questions.slice(0, 30).map((q) => ({ ref: q.ref, question: q.question, answer: q.answer })),
  };
  const prompt = customerSynthesisPrompt(fence("customer_aggregates", JSON.stringify(payload, null, 1)), ctx.language);
  const { data } = await ctx.llm.generateJson({
    agentName: "customer_voice",
    model: env.WIRO_MODEL_CUSTOMER,
    system: prompt.system,
    user: prompt.user,
    schema: customerSynthesis,
    schemaName: "customer_synthesis",
    onUsage: (u) => ctx.usage.llm(u),
  });
  return { aggregates, labels, synthesis: data, notes };
}

