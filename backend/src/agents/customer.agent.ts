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
}

export interface CustomerAnalysis {
  aggregates: CustomerAggregates;
  labels: ReviewLabel[];
  synthesis: CustomerSynthesis | null;
  notes: string[];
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

export async function runCustomerAgent(ctx: AgentContext, productName: string, reviews: ReviewRecord[], questions: QuestionRecord[]): Promise<CustomerAnalysis> {
  const notes: string[] = [];
  const analyzed = reviews.slice(0, env.MAX_REVIEWS_ANALYZED);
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

