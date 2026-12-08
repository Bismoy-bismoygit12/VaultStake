-- Universal Multi-Chain Wallet Asset Discovery & Synchronization Schema Extension

ALTER TYPE "ChainEcosystem" ADD VALUE IF NOT EXISTS 'BITCOIN';
ALTER TYPE "ChainEcosystem" ADD VALUE IF NOT EXISTS 'CARDANO';
ALTER TYPE "ChainEcosystem" ADD VALUE IF NOT EXISTS 'POLKADOT';

ALTER TYPE "WalletSyncCoverage" ADD VALUE IF NOT EXISTS 'FAILED';
ALTER TYPE "WalletSyncCoverage" ADD VALUE IF NOT EXISTS 'UNSUPPORTED';

ALTER TYPE "WalletAssetStandard" ADD VALUE IF NOT EXISTS 'BEP20';
ALTER TYPE "WalletAssetStandard" ADD VALUE IF NOT EXISTS 'TOKEN_2022';
ALTER TYPE "WalletAssetStandard" ADD VALUE IF NOT EXISTS 'CW20';
ALTER TYPE "WalletAssetStandard" ADD VALUE IF NOT EXISTS 'BTC_UTXO';
ALTER TYPE "WalletAssetStandard" ADD VALUE IF NOT EXISTS 'ADA_NATIVE';
ALTER TYPE "WalletAssetStandard" ADD VALUE IF NOT EXISTS 'ADA_CNT';
ALTER TYPE "WalletAssetStandard" ADD VALUE IF NOT EXISTS 'DOT_NATIVE';

ALTER TABLE "wallet_sync_states"
  ADD COLUMN IF NOT EXISTS "native_currency_symbol" TEXT,
  ADD COLUMN IF NOT EXISTS "token_discovery_status" TEXT NOT NULL DEFAULT 'PARTIAL',
  ADD COLUMN IF NOT EXISTS "detected_asset_count" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "wallet_asset_balances"
  ADD COLUMN IF NOT EXISTS "change_24h_pct" DECIMAL(12, 4),
  ADD COLUMN IF NOT EXISTS "discovery_source" TEXT,
  ADD COLUMN IF NOT EXISTS "verification_status" TEXT NOT NULL DEFAULT 'DETECTED',
  ADD COLUMN IF NOT EXISTS "explorer_url" TEXT,
  ADD COLUMN IF NOT EXISTS "is_testnet" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "wallet_asset_balances_chain_id_contract_address_idx"
  ON "wallet_asset_balances" ("chain_id", "contract_address");

CREATE TABLE IF NOT EXISTS "wallet_sync_logs" (
  "id" UUID NOT NULL,
  "wallet_id" UUID NOT NULL,
  "network_code" TEXT NOT NULL,
  "provider_used" TEXT,
  "sync_status" TEXT NOT NULL,
  "detected_asset_count" INTEGER NOT NULL DEFAULT 0,
  "error_message" TEXT,
  "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMP(3),

  CONSTRAINT "wallet_sync_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "wallet_sync_logs_wallet_id_fkey"
    FOREIGN KEY ("wallet_id") REFERENCES "user_wallets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "wallet_sync_logs_wallet_id_started_at_idx"
  ON "wallet_sync_logs" ("wallet_id", "started_at" DESC);
