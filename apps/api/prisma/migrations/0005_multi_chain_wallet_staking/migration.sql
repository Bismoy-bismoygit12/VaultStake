-- CreateEnum
CREATE TYPE "ChainEcosystem" AS ENUM ('EVM', 'SOLANA');
CREATE TYPE "ChainNetworkStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'MAINTENANCE', 'DEPRECATED', 'TESTING');
CREATE TYPE "TokenAssetType" AS ENUM ('NATIVE', 'CONTRACT');
CREATE TYPE "TokenRegistryStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'ARCHIVED');
CREATE TYPE "OnChainTxAction" AS ENUM ('APPROVE', 'STAKE', 'UNSTAKE', 'CLAIM');
CREATE TYPE "OnChainTxMonitorStatus" AS ENUM ('AWAITING_WALLET', 'SUBMITTED', 'PENDING', 'CONFIRMED', 'FAILED', 'REPLACED', 'EXPIRED');

-- AlterTable: exchange_user_references
ALTER TABLE "exchange_user_references"
  ADD COLUMN "primary_wallet_address" TEXT,
  ADD COLUMN "primary_chain_type" "ChainEcosystem",
  ADD COLUMN "auth_method" TEXT NOT NULL DEFAULT 'EXCHANGE_SSO',
  ADD COLUMN "last_login_at" TIMESTAMP(3);

-- AlterTable: staking_networks
ALTER TABLE "staking_networks"
  ADD COLUMN "chain_id" INTEGER,
  ADD COLUMN "network_type" "ChainEcosystem" NOT NULL DEFAULT 'EVM',
  ADD COLUMN "native_currency_name" TEXT NOT NULL DEFAULT 'Ether',
  ADD COLUMN "native_currency_symbol" TEXT NOT NULL DEFAULT 'ETH',
  ADD COLUMN "native_decimals" INTEGER NOT NULL DEFAULT 18,
  ADD COLUMN "logo_url" TEXT,
  ADD COLUMN "confirmations_required" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN "is_testnet" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "status" "ChainNetworkStatus" NOT NULL DEFAULT 'INACTIVE',
  ADD COLUMN "supported_wallets_json" JSONB NOT NULL DEFAULT '["metamask","trustwallet","safepal","walletconnect"]',
  ADD COLUMN "rpc_verified_at" TIMESTAMP(3);

CREATE INDEX "staking_networks_chain_id_idx" ON "staking_networks"("chain_id");
CREATE INDEX "staking_networks_status_idx" ON "staking_networks"("status");

-- AlterTable: staking_assets
ALTER TABLE "staking_assets"
  ADD COLUMN "contract_address" TEXT,
  ADD COLUMN "token_decimals" INTEGER NOT NULL DEFAULT 18,
  ADD COLUMN "token_type" "TokenAssetType" NOT NULL DEFAULT 'NATIVE',
  ADD COLUMN "token_standard" TEXT NOT NULL DEFAULT 'NATIVE',
  ADD COLUMN "explorer_contract_url" TEXT,
  ADD COLUMN "token_status" "TokenRegistryStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "is_verified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "verified_at" TIMESTAMP(3),
  ADD COLUMN "allow_new_staking" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "allow_unstaking" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "allow_reward_claim" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable: user_wallets
CREATE TABLE "user_wallets" (
    "id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "chain_type" "ChainEcosystem" NOT NULL,
    "address" TEXT NOT NULL,
    "checksum_address" TEXT NOT NULL,
    "wallet_provider" TEXT NOT NULL,
    "label" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "verified_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_wallets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "user_wallets_chain_type_address_key" ON "user_wallets"("chain_type", "address");
CREATE INDEX "user_wallets_user_ref_id_is_primary_idx" ON "user_wallets"("user_ref_id", "is_primary");
ALTER TABLE "user_wallets" ADD CONSTRAINT "user_wallets_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: wallet_auth_nonces
CREATE TABLE "wallet_auth_nonces" (
    "id" UUID NOT NULL,
    "nonce" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "chain_type" "ChainEcosystem" NOT NULL,
    "chain_id" INTEGER,
    "domain" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "ip_address" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_auth_nonces_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "wallet_auth_nonces_nonce_key" ON "wallet_auth_nonces"("nonce");
CREATE INDEX "wallet_auth_nonces_address_expires_at_idx" ON "wallet_auth_nonces"("address", "expires_at");

-- CreateTable: wallet_auth_events
CREATE TABLE "wallet_auth_events" (
    "id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "chain_type" "ChainEcosystem" NOT NULL,
    "address" TEXT NOT NULL,
    "wallet_provider" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_auth_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "wallet_auth_events_user_ref_id_created_at_idx" ON "wallet_auth_events"("user_ref_id", "created_at");
ALTER TABLE "wallet_auth_events" ADD CONSTRAINT "wallet_auth_events_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: blockchain_rpc_configs
CREATE TABLE "blockchain_rpc_configs" (
    "id" UUID NOT NULL,
    "network_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "rpc_url_enc" TEXT NOT NULL,
    "ws_url_enc" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_latency_ms" INTEGER,
    "last_checked_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "blockchain_rpc_configs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "blockchain_rpc_configs_network_id_is_active_priority_idx" ON "blockchain_rpc_configs"("network_id", "is_active", "priority");
ALTER TABLE "blockchain_rpc_configs" ADD CONSTRAINT "blockchain_rpc_configs_network_id_fkey" FOREIGN KEY ("network_id") REFERENCES "staking_networks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: staking_pools
CREATE TABLE "staking_pools" (
    "id" UUID NOT NULL,
    "network_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "pool_name" TEXT NOT NULL,
    "contract_address" TEXT NOT NULL,
    "abi_json" JSONB,
    "adapter_key" TEXT NOT NULL DEFAULT 'evm_generic_staking',
    "stake_method" TEXT NOT NULL DEFAULT 'stake',
    "unstake_method" TEXT NOT NULL DEFAULT 'unstake',
    "claim_method" TEXT DEFAULT 'claimRewards',
    "reward_calc_method" TEXT NOT NULL DEFAULT 'ON_CHAIN_ACCRUED',
    "lock_duration_sec" INTEGER NOT NULL DEFAULT 0,
    "unbonding_duration_sec" INTEGER NOT NULL DEFAULT 0,
    "min_amount" DECIMAL(36,18) NOT NULL DEFAULT 0.01,
    "max_amount" DECIMAL(36,18),
    "estimated_apy_bps" INTEGER NOT NULL DEFAULT 450,
    "tvl_amount" DECIMAL(36,18) NOT NULL DEFAULT 0,
    "risk_category" TEXT NOT NULL DEFAULT 'LOW',
    "contract_version" TEXT NOT NULL DEFAULT '1.0',
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'INACTIVE',
    "is_visible" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staking_pools_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "staking_pools_network_id_status_is_visible_idx" ON "staking_pools"("network_id", "status", "is_visible");
CREATE INDEX "staking_pools_asset_id_status_idx" ON "staking_pools"("asset_id", "status");
ALTER TABLE "staking_pools" ADD CONSTRAINT "staking_pools_network_id_fkey" FOREIGN KEY ("network_id") REFERENCES "staking_networks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "staking_pools" ADD CONSTRAINT "staking_pools_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable: transaction_monitoring
CREATE TABLE "transaction_monitoring" (
    "id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "network_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "pool_id" UUID,
    "wallet_address" TEXT NOT NULL,
    "tx_hash" TEXT NOT NULL,
    "action_type" "OnChainTxAction" NOT NULL,
    "amount" DECIMAL(36,18) NOT NULL,
    "status" "OnChainTxMonitorStatus" NOT NULL DEFAULT 'SUBMITTED',
    "confirmations" INTEGER NOT NULL DEFAULT 0,
    "block_number" BIGINT,
    "gas_used" DECIMAL(36,0),
    "fee_paid" DECIMAL(36,18),
    "error_reason" TEXT,
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transaction_monitoring_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "transaction_monitoring_network_id_tx_hash_key" ON "transaction_monitoring"("network_id", "tx_hash");
CREATE INDEX "transaction_monitoring_status_submitted_at_idx" ON "transaction_monitoring"("status", "submitted_at");
CREATE INDEX "transaction_monitoring_user_ref_id_submitted_at_idx" ON "transaction_monitoring"("user_ref_id", "submitted_at");
ALTER TABLE "transaction_monitoring" ADD CONSTRAINT "transaction_monitoring_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transaction_monitoring" ADD CONSTRAINT "transaction_monitoring_network_id_fkey" FOREIGN KEY ("network_id") REFERENCES "staking_networks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transaction_monitoring" ADD CONSTRAINT "transaction_monitoring_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transaction_monitoring" ADD CONSTRAINT "transaction_monitoring_pool_id_fkey" FOREIGN KEY ("pool_id") REFERENCES "staking_pools"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: blockchain_events
CREATE TABLE "blockchain_events" (
    "id" UUID NOT NULL,
    "network_id" UUID NOT NULL,
    "tx_hash" TEXT NOT NULL,
    "log_index" INTEGER NOT NULL,
    "event_name" TEXT NOT NULL,
    "contract_address" TEXT NOT NULL,
    "decoded_json" JSONB NOT NULL,
    "block_number" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blockchain_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "blockchain_events_network_id_tx_hash_log_index_key" ON "blockchain_events"("network_id", "tx_hash", "log_index");
CREATE INDEX "blockchain_events_contract_address_block_number_idx" ON "blockchain_events"("contract_address", "block_number");
ALTER TABLE "blockchain_events" ADD CONSTRAINT "blockchain_events_network_id_fkey" FOREIGN KEY ("network_id") REFERENCES "staking_networks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
