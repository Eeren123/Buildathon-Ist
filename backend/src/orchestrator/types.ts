import type { LlmClient, LlmUsageRecord } from "../services/wiro.service";
import type { ScrapeAttempt, ScrapeClient } from "../services/scrape.service";
import type { NormalizedListing, ProductIdentity } from "../services/normalizer.service";

export type Role = "seller";

export const STAGES = [
  "validating",
  "identifying_product",
  "planning_research",
  "collecting_data",
  "normalizing_data",
  "analyzing_product",
  "analyzing_customer",
  "analyzing_market",
  "generating_decision",
  "validating_results",
  "generating_media",
  "generating_report",
] as const;
export type Stage = (typeof STAGES)[number];
export type StageState = "pending" | "running" | "done" | "failed" | "skipped";

/** Progress percentage reached when a stage completes. */
export const STAGE_PROGRESS: Record<Stage, number> = {
  validating: 3,
  identifying_product: 12,
  planning_research: 20,
  collecting_data: 38,
  normalizing_data: 45,
  analyzing_product: 55,
  analyzing_customer: 62,
  analyzing_market: 68,
  generating_decision: 78,
  validating_results: 82,
  generating_media: 94,
  generating_report: 99,
};

export interface UsageSink {
  llm(rec: LlmUsageRecord): Promise<void>;
  scrape(rec: ScrapeAttempt & { sourceRef?: string }): Promise<void>;
}

export interface AgentContext {
  analysisId: string;
  role: Role;
  language: string;
  llm: LlmClient;
  scraper: ScrapeClient;
  usage: UsageSink;
  warn(code: string, message: string): void;
}

export interface ResolvedProduct extends ProductIdentity {
  imageUrl: string | null;
  description: string | null;
  specifications: Record<string, string>;
  productUrl: string;
  identificationConfidence: number; // heuristic 0..1, NOT a calibrated probability
  identificationMethod: "structured_data" | "structured_data+llm" | "llm_grounded";
  missingFields: string[];
}

export interface SourceRecord {
  ref: string; // S1..
  url: string;
  resolvedUrl: string | null;
  name: string;
  type: "origin" | "same_product" | "competitor";
  status: "fetched" | "failed" | "rejected";
  capturedAt: string | null;
  contentHash: string | null;
  failureReason: string | null;
  scrapeMethod: string | null;
}

export interface ReviewRecord {
  ref: string; // R1..
  sourceRef: string;
  text: string;
  rating: number | null;
  hash: string;
}

export interface QuestionRecord {
  ref: string; // Q1..
  sourceRef: string;
  question: string;
  answer: string | null;
  hash: string;
}

export interface CollectedData {
  product: ResolvedProduct;
  sources: SourceRecord[];
  listings: NormalizedListing[];
  reviews: ReviewRecord[];
  questions: QuestionRecord[];
  searchQueries: string[];
  discoveryNotes: string[];
  /** Store-wide rating summaries per source ref (all ratings on that store, not only the texts we read). */
  storeSummaries?: Record<string, { totalRatings: number | null; averageRating: number | null; starCounts: Record<"1" | "2" | "3" | "4" | "5", number> | null }>;
}
