-- AlterEnum
ALTER TYPE "TokenRegistryStatus" ADD VALUE IF NOT EXISTS 'DRAFT';
ALTER TYPE "TokenRegistryStatus" ADD VALUE IF NOT EXISTS 'PENDING_VERIFICATION';
ALTER TYPE "TokenRegistryStatus" ADD VALUE IF NOT EXISTS 'VERIFIED';
ALTER TYPE "TokenRegistryStatus" ADD VALUE IF NOT EXISTS 'VERIFICATION_FAILED';

-- DropIndex
DROP INDEX IF EXISTS "staking_assets_ticker_key";

-- AlterTable staking_networks
ALTER TABLE "staking_networks"
  ADD COLUMN IF NOT EXISTS "explorer_address_url_template" TEXT;

UPDATE "staking_networks"
SET "explorer_address_url_template" = REPLACE("explorer_tx_url_template", '/tx/{txHash}', '/address/{address}')
WHERE "explorer_address_url_template" IS NULL AND "explorer_tx_url_template" LIKE '%/tx/{txHash}%';

-- AlterTable staking_assets
ALTER TABLE "staking_assets"
  ADD COLUMN IF NOT EXISTS "normalized_identifier" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "is_published" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "detected_name" TEXT,
  ADD COLUMN IF NOT EXISTS "detected_symbol" TEXT,
  ADD COLUMN IF NOT EXISTS "detected_decimals" INTEGER,
  ADD COLUMN IF NOT EXISTS "detected_total_supply" TEXT,
  ADD COLUMN IF NOT EXISTS "detected_standard" TEXT,
  ADD COLUMN IF NOT EXISTS "bytecode_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "contract_verified_source" TEXT,
  ADD COLUMN IF NOT EXISTS "website_url" TEXT,
  ADD COLUMN IF NOT EXISTS "social_links_json" JSONB,
  ADD COLUMN IF NOT EXISTS "coingecko_id" TEXT,
  ADD COLUMN IF NOT EXISTS "market_pair_symbol" TEXT,
  ADD COLUMN IF NOT EXISTS "market_data_source" TEXT,
  ADD COLUMN IF NOT EXISTS "market_cap_usd" DECIMAL(24,2),
  ADD COLUMN IF NOT EXISTS "volume_24h_usd" DECIMAL(24,2),
  ADD COLUMN IF NOT EXISTS "change_24h_pct" DECIMAL(12,4),
  ADD COLUMN IF NOT EXISTS "total_supply_formatted" TEXT,
  ADD COLUMN IF NOT EXISTS "circulating_supply_formatted" TEXT,
  ADD COLUMN IF NOT EXISTS "field_sources_json" JSONB,
  ADD COLUMN IF NOT EXISTS "verification_error" TEXT;

-- Backfill unique normalized identifier and publish state for existing seeded active coins
UPDATE "staking_assets"
SET
  "normalized_identifier" = CASE
    WHEN "token_type" = 'CONTRACT' AND "contract_address" IS NOT NULL THEN LOWER(TRIM("contract_address"))
    ELSE 'NATIVE:' || UPPER(TRIM("ticker"))
  END,
  "is_published" = CASE WHEN "token_status" = 'ACTIVE' AND "is_active" = true THEN true ELSE false END
WHERE "normalized_identifier" = '';

-- AlterTable staking_pools
ALTER TABLE "staking_pools"
  ADD COLUMN IF NOT EXISTS "pool_description" TEXT,
  ADD COLUMN IF NOT EXISTS "pool_logo_url" TEXT,
  ADD COLUMN IF NOT EXISTS "staking_model" "StakingType" NOT NULL DEFAULT 'FLEXIBLE',
  ADD COLUMN IF NOT EXISTS "supported_durations_json" JSONB,
  ADD COLUMN IF NOT EXISTS "early_withdrawal_rules" TEXT,
  ADD COLUMN IF NOT EXISTS "max_capacity" DECIMAL(36,18),
  ADD COLUMN IF NOT EXISTS "reward_distribution_method" TEXT NOT NULL DEFAULT 'CLAIMABLE',
  ADD COLUMN IF NOT EXISTS "reward_token_symbol" TEXT,
  ADD COLUMN IF NOT EXISTS "reward_token_address" TEXT,
  ADD COLUMN IF NOT EXISTS "reward_token_decimals" INTEGER,
  ADD COLUMN IF NOT EXISTS "reward_contract_address" TEXT,
  ADD COLUMN IF NOT EXISTS "reward_funding_info" TEXT,
  ADD COLUMN IF NOT EXISTS "reward_pool_balance" DECIMAL(36,18),
  ADD COLUMN IF NOT EXISTS "starts_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "ends_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "max_participants" INTEGER,
  ADD COLUMN IF NOT EXISTS "tiers_json" JSONB,
  ADD COLUMN IF NOT EXISTS "capabilities_json" JSONB,
  ADD COLUMN IF NOT EXISTS "contract_verification_status" TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
  ADD COLUMN IF NOT EXISTS "verification_report_json" JSONB,
  ADD COLUMN IF NOT EXISTS "last_verified_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "security_review_status" TEXT NOT NULL DEFAULT 'UNREVIEWED';

-- CreateTable network_verification_logs
CREATE TABLE IF NOT EXISTS "network_verification_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "network_id" UUID NOT NULL,
    "rpc_label" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "returned_chain_id" INTEGER,
    "returned_chain_key" TEXT,
    "block_number" TEXT,
    "latency_ms" INTEGER NOT NULL,
    "error_reason" TEXT,
    "checked_by_admin_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "network_verification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable token_verification_logs
CREATE TABLE IF NOT EXISTS "token_verification_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "asset_id" UUID,
    "network_id" UUID NOT NULL,
    "identifier" TEXT NOT NULL,
    "step_status" TEXT NOT NULL,
    "checks_json" JSONB,
    "detected_json" JSONB,
    "error_reason" TEXT,
    "checked_by_admin_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "token_verification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "staking_assets_network_id_normalized_identifier_key" ON "staking_assets"("network_id", "normalized_identifier");
CREATE INDEX IF NOT EXISTS "staking_assets_ticker_idx" ON "staking_assets"("ticker");
CREATE INDEX IF NOT EXISTS "staking_assets_is_active_is_paused_is_published_idx" ON "staking_assets"("is_active", "is_paused", "is_published");
CREATE INDEX IF NOT EXISTS "network_verification_logs_network_id_created_at_idx" ON "network_verification_logs"("network_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "token_verification_logs_asset_id_created_at_idx" ON "token_verification_logs"("asset_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "token_verification_logs_network_id_identifier_created_at_idx" ON "token_verification_logs"("network_id", "identifier", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "network_verification_logs" ADD CONSTRAINT "network_verification_logs_network_id_fkey" FOREIGN KEY ("network_id") REFERENCES "staking_networks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "token_verification_logs" ADD CONSTRAINT "token_verification_logs_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
