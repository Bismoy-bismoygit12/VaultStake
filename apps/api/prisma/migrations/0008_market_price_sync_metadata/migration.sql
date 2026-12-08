-- Add transparent market price synchronization metadata onto staking_assets
ALTER TABLE "staking_assets"
  ADD COLUMN IF NOT EXISTS "price_source" TEXT,
  ADD COLUMN IF NOT EXISTS "price_synced_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "price_status" TEXT NOT NULL DEFAULT 'UNSYNCED';

-- Mark previously seeded historical APY baseline rows explicitly when untouched
UPDATE "apy_history"
SET "source" = 'SEEDED_BASELINE'
WHERE "source" = 'PROVIDER'
  AND "override_reason" IS NULL
  AND "recorded_at" < (SELECT MIN("created_at") FROM "staking_assets") + INTERVAL '1 day';
