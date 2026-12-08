-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "KycStatus" AS ENUM ('VERIFIED', 'PENDING', 'REJECTED');

-- CreateEnum
CREATE TYPE "ExchangeAccountStatus" AS ENUM ('ACTIVE', 'RESTRICTED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "StakingType" AS ENUM ('FLEXIBLE');

-- CreateEnum
CREATE TYPE "RewardDestination" AS ENUM ('EXCHANGE_WALLET', 'PROTOCOL_COMPOUND');

-- CreateEnum
CREATE TYPE "PositionStatus" AS ENUM ('PENDING', 'ACTIVE', 'UNBONDING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "OperationState" AS ENUM ('REQUESTED', 'VALIDATING', 'SUBMITTED', 'PENDING', 'CONFIRMED', 'FAILED', 'REQUIRES_RECONCILIATION');

-- CreateEnum
CREATE TYPE "TransferDirection" AS ENUM ('EXCHANGE_TO_STAKING', 'STAKING_TO_EXCHANGE');

-- CreateEnum
CREATE TYPE "TransactionType" AS ENUM ('STAKE', 'UNSTAKE', 'REWARD_PAID', 'INTERNAL_TRANSFER');

-- CreateEnum
CREATE TYPE "TransactionStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED', 'REQUIRES_RECONCILIATION');

-- CreateEnum
CREATE TYPE "LedgerBucket" AS ENUM ('AVAILABLE', 'STAKED', 'UNBONDING', 'REWARD', 'PLATFORM_FEE', 'RETURNED');

-- CreateEnum
CREATE TYPE "ValidatorHealth" AS ENUM ('HEALTHY', 'DEGRADED', 'SLASHED', 'OFFLINE');

-- CreateEnum
CREATE TYPE "AdminRoleType" AS ENUM ('SUPER_ADMIN', 'OPS_FINANCE', 'SUPPORT_CONTENT');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "CmsStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateTable
CREATE TABLE "exchange_user_references" (
    "id" UUID NOT NULL,
    "exchange_user_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "country_code" VARCHAR(8) NOT NULL,
    "kyc_status" "KycStatus" NOT NULL,
    "account_status" "ExchangeAccountStatus" NOT NULL,
    "is_staking_restricted" BOOLEAN NOT NULL DEFAULT false,
    "restriction_reason" TEXT,
    "restricted_at" TIMESTAMP(3),
    "restricted_by_admin_id" UUID,
    "last_synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exchange_user_references_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_eligibility_snapshots" (
    "id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "kyc_status" "KycStatus" NOT NULL,
    "country_code" VARCHAR(8) NOT NULL,
    "account_status" "ExchangeAccountStatus" NOT NULL,
    "is_country_restricted" BOOLEAN NOT NULL,
    "is_eligible_to_stake" BOOLEAN NOT NULL,
    "ineligibility_reason" TEXT,
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_eligibility_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sso_sessions" (
    "id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "jti_hash" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sso_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "terms_acceptances" (
    "id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "terms_version" TEXT NOT NULL,
    "risk_version" TEXT NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "terms_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "restricted_countries" (
    "country_code" VARCHAR(8) NOT NULL,
    "country_name" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "restricted_countries_pkey" PRIMARY KEY ("country_code")
);

-- CreateTable
CREATE TABLE "staking_networks" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "explorer_tx_url_template" TEXT NOT NULL,
    "is_under_maintenance" BOOLEAN NOT NULL DEFAULT false,
    "maintenance_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staking_networks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staking_providers" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "custody_model" TEXT NOT NULL,
    "custody_notes" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "health_status" TEXT NOT NULL DEFAULT 'HEALTHY',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staking_providers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staking_assets" (
    "id" UUID NOT NULL,
    "network_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "ticker" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "logo_url" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "staking_type" "StakingType" NOT NULL DEFAULT 'FLEXIBLE',
    "min_stake" DECIMAL(36,18) NOT NULL,
    "max_stake" DECIMAL(36,18) NOT NULL,
    "unbonding_hours" INTEGER NOT NULL,
    "partial_unstake_allowed" BOOLEAN NOT NULL DEFAULT true,
    "reward_accrual_during_unbonding" BOOLEAN NOT NULL DEFAULT false,
    "reward_payout_frequency" TEXT NOT NULL,
    "reward_destination" "RewardDestination" NOT NULL DEFAULT 'EXCHANGE_WALLET',
    "platform_fee_bps" INTEGER NOT NULL,
    "gross_apy_bps" INTEGER NOT NULL,
    "net_apy_bps" INTEGER NOT NULL,
    "reference_usd_price" DECIMAL(18,8) NOT NULL,
    "slashing_risk_summary" TEXT NOT NULL,
    "price_risk_summary" TEXT NOT NULL,
    "liquidity_risk_summary" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_paused" BOOLEAN NOT NULL DEFAULT false,
    "pause_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staking_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "validators" (
    "id" UUID NOT NULL,
    "network_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "operator_address" TEXT NOT NULL,
    "uptime_pct" DECIMAL(5,2) NOT NULL,
    "commission_bps" INTEGER NOT NULL,
    "total_delegated" DECIMAL(36,18) NOT NULL DEFAULT 0,
    "slashing_events_count" INTEGER NOT NULL DEFAULT 0,
    "health_status" "ValidatorHealth" NOT NULL DEFAULT 'HEALTHY',
    "allow_new_delegations" BOOLEAN NOT NULL DEFAULT true,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "validators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "apy_history" (
    "id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "gross_apy_bps" INTEGER NOT NULL,
    "provider_commission_bps" INTEGER NOT NULL,
    "platform_fee_bps" INTEGER NOT NULL,
    "net_apy_bps" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "override_reason" TEXT,
    "requested_by_admin_id" UUID,
    "approved_by_admin_id" UUID,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "apy_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_events" (
    "id" UUID NOT NULL,
    "network_id" UUID,
    "asset_id" UUID,
    "title_en" TEXT NOT NULL,
    "title_bn" TEXT NOT NULL,
    "message_en" TEXT NOT NULL,
    "message_bn" TEXT NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staking_positions" (
    "id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "validator_id" UUID NOT NULL,
    "staked_amount" DECIMAL(36,18) NOT NULL DEFAULT 0,
    "unbonding_amount" DECIMAL(36,18) NOT NULL DEFAULT 0,
    "total_rewards_earned" DECIMAL(36,18) NOT NULL DEFAULT 0,
    "pending_rewards" DECIMAL(36,18) NOT NULL DEFAULT 0,
    "status" "PositionStatus" NOT NULL DEFAULT 'PENDING',
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staking_positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staking_requests" (
    "id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "position_id" UUID,
    "amount" DECIMAL(36,18) NOT NULL,
    "platform_fee_bps" INTEGER NOT NULL,
    "state" "OperationState" NOT NULL DEFAULT 'REQUESTED',
    "exchange_ref" TEXT,
    "provider_ref" TEXT,
    "tx_hash" TEXT,
    "funds_moved" BOOLEAN NOT NULL DEFAULT false,
    "two_fa_verified_at" TIMESTAMP(3) NOT NULL,
    "failure_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staking_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unstaking_requests" (
    "id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "position_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "amount" DECIMAL(36,18) NOT NULL,
    "state" "OperationState" NOT NULL DEFAULT 'REQUESTED',
    "provider_ref" TEXT,
    "tx_hash" TEXT,
    "two_fa_verified_at" TIMESTAMP(3) NOT NULL,
    "estimated_return_at" TIMESTAMP(3) NOT NULL,
    "failure_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "unstaking_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unbonding_records" (
    "id" UUID NOT NULL,
    "unstaking_request_id" UUID NOT NULL,
    "position_id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "amount" DECIMAL(36,18) NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "estimated_return_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),
    "return_transfer_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'UNBONDING',

    CONSTRAINT "unbonding_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "position_status_history" (
    "id" UUID NOT NULL,
    "position_id" UUID NOT NULL,
    "from_status" "PositionStatus",
    "to_status" "PositionStatus" NOT NULL,
    "reason" TEXT,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "position_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reward_records" (
    "id" UUID NOT NULL,
    "provider_reward_ref" TEXT NOT NULL,
    "asset_id" UUID NOT NULL,
    "gross_amount" DECIMAL(36,18) NOT NULL,
    "provider_fee_amount" DECIMAL(36,18) NOT NULL,
    "platform_fee_amount" DECIMAL(36,18) NOT NULL,
    "net_distributed" DECIMAL(36,18) NOT NULL,
    "reward_period_start" TIMESTAMP(3) NOT NULL,
    "reward_period_end" TIMESTAMP(3) NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reward_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reward_allocations" (
    "id" UUID NOT NULL,
    "reward_record_id" UUID NOT NULL,
    "position_id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "gross_amount" DECIMAL(36,18) NOT NULL,
    "fee_amount" DECIMAL(36,18) NOT NULL,
    "net_amount" DECIMAL(36,18) NOT NULL,
    "usd_value_at_pay" DECIMAL(18,2) NOT NULL,
    "tx_reference" TEXT NOT NULL,
    "payoutStatus" TEXT NOT NULL DEFAULT 'PAID',
    "paid_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reward_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reward_reconciliation_records" (
    "id" UUID NOT NULL,
    "reconcile_date" DATE NOT NULL,
    "asset_id" UUID NOT NULL,
    "provider_total" DECIMAL(36,18) NOT NULL,
    "allocated_total" DECIMAL(36,18) NOT NULL,
    "discrepancy" DECIMAL(36,18) NOT NULL,
    "status" TEXT NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reward_reconciliation_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "internal_transfers" (
    "id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "direction" "TransferDirection" NOT NULL,
    "amount" DECIMAL(36,18) NOT NULL,
    "exchange_ref" TEXT,
    "status" "TransactionStatus" NOT NULL DEFAULT 'PENDING',
    "failure_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "internal_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_ledger_entries" (
    "id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "asset_ticker" TEXT NOT NULL,
    "bucket" "LedgerBucket" NOT NULL,
    "delta_amount" DECIMAL(36,18) NOT NULL,
    "reference_type" TEXT NOT NULL,
    "reference_id" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_reconciliation_records" (
    "id" UUID NOT NULL,
    "reconcile_date" DATE NOT NULL,
    "matched_count" INTEGER NOT NULL,
    "missing_count" INTEGER NOT NULL,
    "mismatch_count" INTEGER NOT NULL,
    "pending_count" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "details_json" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_reconciliation_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staking_transactions" (
    "id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "position_id" UUID,
    "tx_type" "TransactionType" NOT NULL,
    "amount" DECIMAL(36,18) NOT NULL,
    "fee" DECIMAL(36,18) NOT NULL DEFAULT 0,
    "status" "TransactionStatus" NOT NULL DEFAULT 'PENDING',
    "blockchain_tx_hash" TEXT,
    "exchange_ref" TEXT,
    "reference_entity_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staking_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_status_history" (
    "id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "status" "TransactionStatus" NOT NULL,
    "note" TEXT,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transaction_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_ref_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "title_en" TEXT NOT NULL,
    "title_bn" TEXT NOT NULL,
    "body_en" TEXT NOT NULL,
    "body_bn" TEXT NOT NULL,
    "link_url" TEXT,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "user_ref_id" UUID NOT NULL,
    "reward_frequency" TEXT NOT NULL DEFAULT 'INDIVIDUAL',
    "promotional_enabled" BOOLEAN NOT NULL DEFAULT false,
    "informational_enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_ref_id")
);

-- CreateTable
CREATE TABLE "user_preferences" (
    "user_ref_id" UUID NOT NULL,
    "theme" TEXT NOT NULL DEFAULT 'dark',
    "locale" TEXT NOT NULL DEFAULT 'en',
    "onboarding_completed" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_preferences_pkey" PRIMARY KEY ("user_ref_id")
);

-- CreateTable
CREATE TABLE "admin_users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "external_sub" TEXT NOT NULL,
    "role" "AdminRoleType" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" UUID NOT NULL,
    "action_type" TEXT NOT NULL,
    "target_entity" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "payload_json" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "reviewed_by_id" UUID,
    "review_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_at" TIMESTAMP(3),

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_audit_logs" (
    "id" UUID NOT NULL,
    "admin_user_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "previous_value" JSONB,
    "new_value" JSONB,
    "ip_address" TEXT,
    "session_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cms_pages" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title_en" TEXT NOT NULL,
    "title_bn" TEXT NOT NULL,
    "body_en" TEXT NOT NULL,
    "body_bn" TEXT NOT NULL,
    "version" TEXT NOT NULL DEFAULT '1.0',
    "status" "CmsStatus" NOT NULL DEFAULT 'PUBLISHED',
    "published_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cms_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "help_articles" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title_en" TEXT NOT NULL,
    "title_bn" TEXT NOT NULL,
    "summary_en" TEXT NOT NULL,
    "summary_bn" TEXT NOT NULL,
    "content_en" TEXT NOT NULL,
    "content_bn" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" "CmsStatus" NOT NULL DEFAULT 'PUBLISHED',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "help_articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "faq_items" (
    "id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "question_en" TEXT NOT NULL,
    "question_bn" TEXT NOT NULL,
    "answer_en" TEXT NOT NULL,
    "answer_bn" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" "CmsStatus" NOT NULL DEFAULT 'PUBLISHED',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "faq_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcements" (
    "id" UUID NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'INFO',
    "title_en" TEXT NOT NULL,
    "title_bn" TEXT NOT NULL,
    "body_en" TEXT NOT NULL,
    "body_bn" TEXT NOT NULL,
    "status" "CmsStatus" NOT NULL DEFAULT 'PUBLISHED',
    "published_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "exchange_user_references_exchange_user_id_key" ON "exchange_user_references"("exchange_user_id");

-- CreateIndex
CREATE INDEX "exchange_user_references_email_idx" ON "exchange_user_references"("email");

-- CreateIndex
CREATE INDEX "exchange_user_references_country_code_idx" ON "exchange_user_references"("country_code");

-- CreateIndex
CREATE INDEX "user_eligibility_snapshots_user_ref_id_captured_at_idx" ON "user_eligibility_snapshots"("user_ref_id", "captured_at");

-- CreateIndex
CREATE UNIQUE INDEX "sso_sessions_jti_hash_key" ON "sso_sessions"("jti_hash");

-- CreateIndex
CREATE UNIQUE INDEX "sso_sessions_token_hash_key" ON "sso_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sso_sessions_user_ref_id_expires_at_idx" ON "sso_sessions"("user_ref_id", "expires_at");

-- CreateIndex
CREATE INDEX "terms_acceptances_user_ref_id_accepted_at_idx" ON "terms_acceptances"("user_ref_id", "accepted_at");

-- CreateIndex
CREATE UNIQUE INDEX "terms_acceptances_user_ref_id_terms_version_risk_version_key" ON "terms_acceptances"("user_ref_id", "terms_version", "risk_version");

-- CreateIndex
CREATE UNIQUE INDEX "staking_networks_code_key" ON "staking_networks"("code");

-- CreateIndex
CREATE UNIQUE INDEX "staking_providers_code_key" ON "staking_providers"("code");

-- CreateIndex
CREATE UNIQUE INDEX "staking_assets_ticker_key" ON "staking_assets"("ticker");

-- CreateIndex
CREATE INDEX "staking_assets_network_id_idx" ON "staking_assets"("network_id");

-- CreateIndex
CREATE INDEX "staking_assets_is_active_is_paused_idx" ON "staking_assets"("is_active", "is_paused");

-- CreateIndex
CREATE UNIQUE INDEX "validators_operator_address_key" ON "validators"("operator_address");

-- CreateIndex
CREATE INDEX "validators_network_id_allow_new_delegations_idx" ON "validators"("network_id", "allow_new_delegations");

-- CreateIndex
CREATE INDEX "apy_history_asset_id_recorded_at_idx" ON "apy_history"("asset_id", "recorded_at");

-- CreateIndex
CREATE INDEX "maintenance_events_is_active_starts_at_idx" ON "maintenance_events"("is_active", "starts_at");

-- CreateIndex
CREATE INDEX "staking_positions_user_ref_id_status_idx" ON "staking_positions"("user_ref_id", "status");

-- CreateIndex
CREATE INDEX "staking_positions_asset_id_status_idx" ON "staking_positions"("asset_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "staking_requests_idempotency_key_key" ON "staking_requests"("idempotency_key");

-- CreateIndex
CREATE INDEX "staking_requests_user_ref_id_state_idx" ON "staking_requests"("user_ref_id", "state");

-- CreateIndex
CREATE INDEX "staking_requests_state_created_at_idx" ON "staking_requests"("state", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "unstaking_requests_idempotency_key_key" ON "unstaking_requests"("idempotency_key");

-- CreateIndex
CREATE INDEX "unstaking_requests_user_ref_id_state_idx" ON "unstaking_requests"("user_ref_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "unbonding_records_unstaking_request_id_key" ON "unbonding_records"("unstaking_request_id");

-- CreateIndex
CREATE INDEX "unbonding_records_status_estimated_return_at_idx" ON "unbonding_records"("status", "estimated_return_at");

-- CreateIndex
CREATE INDEX "position_status_history_position_id_recorded_at_idx" ON "position_status_history"("position_id", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "reward_records_provider_reward_ref_key" ON "reward_records"("provider_reward_ref");

-- CreateIndex
CREATE INDEX "reward_records_asset_id_reward_period_end_idx" ON "reward_records"("asset_id", "reward_period_end");

-- CreateIndex
CREATE UNIQUE INDEX "reward_allocations_tx_reference_key" ON "reward_allocations"("tx_reference");

-- CreateIndex
CREATE INDEX "reward_allocations_user_ref_id_paid_at_idx" ON "reward_allocations"("user_ref_id", "paid_at");

-- CreateIndex
CREATE UNIQUE INDEX "reward_allocations_reward_record_id_position_id_key" ON "reward_allocations"("reward_record_id", "position_id");

-- CreateIndex
CREATE UNIQUE INDEX "reward_reconciliation_records_reconcile_date_asset_id_key" ON "reward_reconciliation_records"("reconcile_date", "asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "internal_transfers_idempotency_key_key" ON "internal_transfers"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "internal_transfers_exchange_ref_key" ON "internal_transfers"("exchange_ref");

-- CreateIndex
CREATE INDEX "internal_transfers_user_ref_id_created_at_idx" ON "internal_transfers"("user_ref_id", "created_at");

-- CreateIndex
CREATE INDEX "financial_ledger_entries_user_ref_id_asset_ticker_created_a_idx" ON "financial_ledger_entries"("user_ref_id", "asset_ticker", "created_at");

-- CreateIndex
CREATE INDEX "financial_ledger_entries_reference_type_reference_id_idx" ON "financial_ledger_entries"("reference_type", "reference_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_reconciliation_records_reconcile_date_key" ON "ledger_reconciliation_records"("reconcile_date");

-- CreateIndex
CREATE INDEX "staking_transactions_user_ref_id_created_at_idx" ON "staking_transactions"("user_ref_id", "created_at");

-- CreateIndex
CREATE INDEX "staking_transactions_tx_type_status_idx" ON "staking_transactions"("tx_type", "status");

-- CreateIndex
CREATE INDEX "transaction_status_history_transaction_id_recorded_at_idx" ON "transaction_status_history"("transaction_id", "recorded_at");

-- CreateIndex
CREATE INDEX "notifications_user_ref_id_is_read_created_at_idx" ON "notifications"("user_ref_id", "is_read", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "admin_users_email_key" ON "admin_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "admin_users_external_sub_key" ON "admin_users"("external_sub");

-- CreateIndex
CREATE INDEX "approval_requests_status_created_at_idx" ON "approval_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "admin_audit_logs_admin_user_id_created_at_idx" ON "admin_audit_logs"("admin_user_id", "created_at");

-- CreateIndex
CREATE INDEX "admin_audit_logs_target_type_target_id_idx" ON "admin_audit_logs"("target_type", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "cms_pages_slug_key" ON "cms_pages"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "help_articles_slug_key" ON "help_articles"("slug");

-- AddForeignKey
ALTER TABLE "user_eligibility_snapshots" ADD CONSTRAINT "user_eligibility_snapshots_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sso_sessions" ADD CONSTRAINT "sso_sessions_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "terms_acceptances" ADD CONSTRAINT "terms_acceptances_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staking_assets" ADD CONSTRAINT "staking_assets_network_id_fkey" FOREIGN KEY ("network_id") REFERENCES "staking_networks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staking_assets" ADD CONSTRAINT "staking_assets_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "staking_providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "validators" ADD CONSTRAINT "validators_network_id_fkey" FOREIGN KEY ("network_id") REFERENCES "staking_networks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "validators" ADD CONSTRAINT "validators_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "staking_providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "apy_history" ADD CONSTRAINT "apy_history_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_events" ADD CONSTRAINT "maintenance_events_network_id_fkey" FOREIGN KEY ("network_id") REFERENCES "staking_networks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_events" ADD CONSTRAINT "maintenance_events_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staking_positions" ADD CONSTRAINT "staking_positions_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staking_positions" ADD CONSTRAINT "staking_positions_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staking_positions" ADD CONSTRAINT "staking_positions_validator_id_fkey" FOREIGN KEY ("validator_id") REFERENCES "validators"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staking_requests" ADD CONSTRAINT "staking_requests_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staking_requests" ADD CONSTRAINT "staking_requests_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staking_requests" ADD CONSTRAINT "staking_requests_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "staking_positions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unstaking_requests" ADD CONSTRAINT "unstaking_requests_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unstaking_requests" ADD CONSTRAINT "unstaking_requests_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "staking_positions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unstaking_requests" ADD CONSTRAINT "unstaking_requests_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unbonding_records" ADD CONSTRAINT "unbonding_records_unstaking_request_id_fkey" FOREIGN KEY ("unstaking_request_id") REFERENCES "unstaking_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unbonding_records" ADD CONSTRAINT "unbonding_records_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "staking_positions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unbonding_records" ADD CONSTRAINT "unbonding_records_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position_status_history" ADD CONSTRAINT "position_status_history_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "staking_positions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_records" ADD CONSTRAINT "reward_records_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_allocations" ADD CONSTRAINT "reward_allocations_reward_record_id_fkey" FOREIGN KEY ("reward_record_id") REFERENCES "reward_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_allocations" ADD CONSTRAINT "reward_allocations_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "staking_positions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_allocations" ADD CONSTRAINT "reward_allocations_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_reconciliation_records" ADD CONSTRAINT "reward_reconciliation_records_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "internal_transfers" ADD CONSTRAINT "internal_transfers_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "internal_transfers" ADD CONSTRAINT "internal_transfers_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staking_transactions" ADD CONSTRAINT "staking_transactions_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staking_transactions" ADD CONSTRAINT "staking_transactions_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "staking_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staking_transactions" ADD CONSTRAINT "staking_transactions_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "staking_positions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_status_history" ADD CONSTRAINT "transaction_status_history_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "staking_transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_user_ref_id_fkey" FOREIGN KEY ("user_ref_id") REFERENCES "exchange_user_references"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_audit_logs" ADD CONSTRAINT "admin_audit_logs_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

