-- CreateEnum
CREATE TYPE "WalletSyncCoverage" AS ENUM ('FULL', 'PARTIAL', 'LIMITED', 'SYNCING', 'UNAVAILABLE');

-- CreateEnum
CREATE TYPE "WalletAssetStandard" AS ENUM ('NATIVE', 'ERC20', 'SPL', 'COSMOS_BANK', 'IBC');

-- CreateEnum
CREATE TYPE "WalletTxDirection" AS ENUM ('SENT', 'RECEIVED', 'SELF', 'CONTRACT', 'STAKING', 'IBC', 'FAILED', 'OTHER');

-- CreateEnum
CREATE TYPE "WalletTxCategory" AS ENUM ('NATIVE_TRANSFER', 'TOKEN_TRANSFER', 'NFT_TRANSFER', 'CONTRACT_INTERACTION', 'STAKING', 'IBC_TRANSFER', 'FAILED', 'OTHER');

-- CreateEnum
CREATE TYPE "WalletTxStatus" AS ENUM ('SUCCESS', 'FAILED', 'PENDING');

-- CreateTable
CREATE TABLE "wallet_sync_states" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "wallet_id" UUID NOT NULL,
    "chain_type" "ChainEcosystem" NOT NULL,
    "network_code" TEXT NOT NULL,
    "network_name" TEXT NOT NULL,
    "chain_id" INTEGER,
    "chain_identifier" TEXT,
    "coverage_status" "WalletSyncCoverage" NOT NULL DEFAULT 'LIMITED',
    "provider_used" TEXT,
    "cursor_json" JSONB,
    "total_synced_txs" INTEGER NOT NULL DEFAULT 0,
    "latest_tx_at" TIMESTAMP(3),
    "sync_error" TEXT,
    "last_synced_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallet_sync_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_asset_balances" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "wallet_id" UUID NOT NULL,
    "chain_type" "ChainEcosystem" NOT NULL,
    "network_code" TEXT NOT NULL,
    "network_name" TEXT NOT NULL,
    "chain_id" INTEGER,
    "chain_identifier" TEXT,
    "asset_key" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "standard" "WalletAssetStandard" NOT NULL,
    "contract_address" TEXT,
    "decimals" INTEGER NOT NULL,
    "balance_raw" TEXT NOT NULL,
    "balance_formatted" TEXT NOT NULL,
    "logo_url" TEXT,
    "usd_price" DECIMAL(24,8),
    "usd_value" DECIMAL(24,8),
    "price_source" TEXT,
    "is_supported_token" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_asset_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "wallet_id" UUID NOT NULL,
    "chain_type" "ChainEcosystem" NOT NULL,
    "network_code" TEXT NOT NULL,
    "network_name" TEXT NOT NULL,
    "chain_id" INTEGER,
    "chain_identifier" TEXT,
    "tx_hash" TEXT NOT NULL,
    "log_key" TEXT NOT NULL DEFAULT 'main',
    "direction" "WalletTxDirection" NOT NULL,
    "category" "WalletTxCategory" NOT NULL,
    "tx_type_label" TEXT NOT NULL,
    "status" "WalletTxStatus" NOT NULL DEFAULT 'SUCCESS',
    "asset_symbol" TEXT,
    "asset_name" TEXT,
    "token_standard" TEXT,
    "token_contract_address" TEXT,
    "token_decimals" INTEGER,
    "amount_raw" TEXT,
    "amount_formatted" TEXT,
    "native_value_formatted" TEXT,
    "from_address" TEXT,
    "to_address" TEXT,
    "block_number_or_slot" TEXT,
    "block_timestamp" TIMESTAMP(3),
    "fee_formatted" TEXT,
    "fee_symbol" TEXT,
    "gas_used" TEXT,
    "gas_price" TEXT,
    "explorer_url" TEXT,
    "provider_used" TEXT,
    "metadata_json" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallet_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wallet_sync_states_wallet_id_last_synced_at_idx" ON "wallet_sync_states"("wallet_id", "last_synced_at");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_sync_states_wallet_id_network_code_key" ON "wallet_sync_states"("wallet_id", "network_code");

-- CreateIndex
CREATE INDEX "wallet_asset_balances_wallet_id_network_code_idx" ON "wallet_asset_balances"("wallet_id", "network_code");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_asset_balances_wallet_id_network_code_asset_key_key" ON "wallet_asset_balances"("wallet_id", "network_code", "asset_key");

-- CreateIndex
CREATE INDEX "wallet_transactions_wallet_id_block_timestamp_idx" ON "wallet_transactions"("wallet_id", "block_timestamp" DESC);

-- CreateIndex
CREATE INDEX "wallet_transactions_wallet_id_network_code_category_status_idx" ON "wallet_transactions"("wallet_id", "network_code", "category", "status");

-- CreateIndex
CREATE INDEX "wallet_transactions_tx_hash_idx" ON "wallet_transactions"("tx_hash");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_transactions_wallet_id_network_code_tx_hash_log_key_key" ON "wallet_transactions"("wallet_id", "network_code", "tx_hash", "log_key");

-- AddForeignKey
ALTER TABLE "wallet_sync_states" ADD CONSTRAINT "wallet_sync_states_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "user_wallets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_asset_balances" ADD CONSTRAINT "wallet_asset_balances_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "user_wallets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "user_wallets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
