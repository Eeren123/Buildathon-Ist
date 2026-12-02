-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('buyer', 'seller');

-- CreateEnum
CREATE TYPE "AnalysisStatus" AS ENUM ('queued', 'validating', 'identifying_product', 'planning_research', 'collecting_data', 'normalizing_data', 'analyzing_product', 'analyzing_customer', 'analyzing_market', 'generating_decision', 'validating_results', 'generating_media', 'generating_report', 'completed', 'partial', 'failed');

-- CreateEnum
CREATE TYPE "CostSource" AS ENUM ('reported', 'estimated', 'unknown');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "api_key_hash" TEXT NOT NULL,
    "api_key_prefix" TEXT NOT NULL,
    "monthly_budget_usd" DECIMAL(12,4),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analysis_jobs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "UserRole" NOT NULL,
    "product_url" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'tr',
    "currency" TEXT,
    "status" "AnalysisStatus" NOT NULL DEFAULT 'queued',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "stages" JSONB NOT NULL DEFAULT '{}',
    "checkpoints" JSONB NOT NULL DEFAULT '{}',
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "error_code" TEXT,
    "error_message" TEXT,
    "idempotency_key" TEXT,
    "product_id" UUID,
    "result_product" JSONB,
    "result_market" JSONB,
    "result_customer" JSONB,
    "result_decision" JSONB,
    "validation" JSONB,
    "confidence" JSONB,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "total_duration_ms" INTEGER,
    "total_cost_usd" DECIMAL(12,6),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "analysis_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "brand" TEXT,
    "model" TEXT,
    "category" TEXT,
    "variant" TEXT,
    "title" TEXT,
    "image_url" TEXT,
    "specifications" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sources" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "source_name" TEXT NOT NULL,
    "source_url" TEXT NOT NULL,
    "resolved_url" TEXT,
    "source_type" TEXT NOT NULL,
    "captured_at" TIMESTAMP(3),
    "status" TEXT NOT NULL,
    "failure_reason" TEXT,
    "content_hash" TEXT,
    "ref" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_listings" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "product_id" UUID,
    "source_id" UUID NOT NULL,
    "ref" TEXT NOT NULL,
    "title" TEXT,
    "price" DECIMAL(14,2),
    "currency" CHAR(3),
    "stock_status" TEXT NOT NULL,
    "listing_type" TEXT NOT NULL,
    "variant_match_status" TEXT NOT NULL,
    "variant_match_reason" TEXT,
    "extraction" TEXT NOT NULL,
    "rating" DECIMAL(3,2),
    "rating_count" INTEGER,
    "captured_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "ref" TEXT NOT NULL,
    "anonymized_review_text" TEXT NOT NULL,
    "rating" DECIMAL(3,2),
    "text_hash" TEXT NOT NULL,
    "sentiment" TEXT,
    "aspect_category" TEXT[],
    "evidence_reference" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_questions" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "ref" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT,
    "text_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insights" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "agent_name" TEXT NOT NULL,
    "insight_type" TEXT NOT NULL,
    "finding" TEXT NOT NULL,
    "evidence_ids" TEXT[],
    "confidence_score" DECIMAL(4,3),
    "validation_status" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "insights_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "llm_usage" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "agent_name" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "reasoning_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DECIMAL(12,6),
    "cost_source" "CostSource" NOT NULL DEFAULT 'unknown',
    "latency_ms" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "error_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scrape_usage" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "source_id" UUID,
    "request_url" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "http_status" INTEGER,
    "target_status" INTEGER,
    "credits_used" INTEGER,
    "cost_usd" DECIMAL(12,6),
    "cost_source" "CostSource" NOT NULL DEFAULT 'unknown',
    "status" TEXT NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scrape_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_assets" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "media_type" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "input_image_url" TEXT NOT NULL,
    "cache_key" TEXT NOT NULL,
    "request_id" TEXT,
    "status" TEXT NOT NULL,
    "provider_url" TEXT,
    "media_url" TEXT,
    "thumbnail_url" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "duration_seconds" DECIMAL(6,2),
    "cost_usd" DECIMAL(12,6),
    "cost_source" "CostSource" NOT NULL DEFAULT 'unknown',
    "reused_from_id" UUID,
    "fidelity_flag" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reports" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "report_type" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "report_url" TEXT NOT NULL,
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analysis_events" (
    "id" BIGSERIAL NOT NULL,
    "analysis_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analysis_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_api_key_hash_key" ON "users"("api_key_hash");

-- CreateIndex
CREATE INDEX "analysis_jobs_user_id_created_at_idx" ON "analysis_jobs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "analysis_jobs_status_idx" ON "analysis_jobs"("status");

-- CreateIndex
CREATE UNIQUE INDEX "analysis_jobs_user_id_idempotency_key_key" ON "analysis_jobs"("user_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "products_fingerprint_key" ON "products"("fingerprint");

-- CreateIndex
CREATE INDEX "sources_analysis_id_idx" ON "sources"("analysis_id");

-- CreateIndex
CREATE UNIQUE INDEX "sources_analysis_id_source_url_key" ON "sources"("analysis_id", "source_url");

-- CreateIndex
CREATE UNIQUE INDEX "sources_analysis_id_ref_key" ON "sources"("analysis_id", "ref");

-- CreateIndex
CREATE INDEX "product_listings_analysis_id_idx" ON "product_listings"("analysis_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_listings_analysis_id_ref_key" ON "product_listings"("analysis_id", "ref");

-- CreateIndex
CREATE INDEX "reviews_source_id_idx" ON "reviews"("source_id");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_source_id_text_hash_key" ON "reviews"("source_id", "text_hash");

-- CreateIndex
CREATE INDEX "product_questions_analysis_id_idx" ON "product_questions"("analysis_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_questions_source_id_text_hash_key" ON "product_questions"("source_id", "text_hash");

-- CreateIndex
CREATE INDEX "insights_analysis_id_agent_name_idx" ON "insights"("analysis_id", "agent_name");

-- CreateIndex
CREATE INDEX "llm_usage_analysis_id_idx" ON "llm_usage"("analysis_id");

-- CreateIndex
CREATE INDEX "scrape_usage_analysis_id_idx" ON "scrape_usage"("analysis_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_request_id_key" ON "media_assets"("request_id");

-- CreateIndex
CREATE INDEX "media_assets_cache_key_status_idx" ON "media_assets"("cache_key", "status");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_analysis_id_media_type_key" ON "media_assets"("analysis_id", "media_type");

-- CreateIndex
CREATE UNIQUE INDEX "reports_analysis_id_format_key" ON "reports"("analysis_id", "format");

-- CreateIndex
CREATE INDEX "analysis_events_analysis_id_id_idx" ON "analysis_events"("analysis_id", "id");

-- AddForeignKey
ALTER TABLE "analysis_jobs" ADD CONSTRAINT "analysis_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_jobs" ADD CONSTRAINT "analysis_jobs_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sources" ADD CONSTRAINT "sources_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analysis_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_listings" ADD CONSTRAINT "product_listings_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analysis_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_listings" ADD CONSTRAINT "product_listings_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_listings" ADD CONSTRAINT "product_listings_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_questions" ADD CONSTRAINT "product_questions_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analysis_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_questions" ADD CONSTRAINT "product_questions_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insights" ADD CONSTRAINT "insights_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analysis_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "llm_usage" ADD CONSTRAINT "llm_usage_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analysis_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scrape_usage" ADD CONSTRAINT "scrape_usage_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analysis_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scrape_usage" ADD CONSTRAINT "scrape_usage_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analysis_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analysis_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_events" ADD CONSTRAINT "analysis_events_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analysis_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
