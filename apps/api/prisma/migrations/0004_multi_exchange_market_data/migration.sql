-- CreateEnum
CREATE TYPE "ExchangeCompatibilityClass" AS ENUM ('FULLY_COMPATIBLE', 'PARTIALLY_COMPATIBLE', 'REST_ONLY', 'WEBSOCKET_ONLY', 'UNSUPPORTED', 'TEMPORARILY_UNAVAILABLE');

-- CreateEnum
CREATE TYPE "ExchangeHealthStatus" AS ENUM ('ONLINE', 'DEGRADED', 'OFFLINE', 'RATE_LIMITED', 'GEO_RESTRICTED');

-- CreateEnum
CREATE TYPE "MarketSourceMode" AS ENUM ('SINGLE', 'PREFERRED_FALLBACK', 'MULTI_COMPARISON');

-- CreateEnum
CREATE TYPE "MarketFeedStatus" AS ENUM ('LIVE', 'DELAYED', 'STALE', 'DISCONNECTED', 'RECONNECTING');

-- CreateEnum
CREATE TYPE "DiscoveryApprovalStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "exchange_providers" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "docs_url" TEXT NOT NULL,
    "rest_base_url" TEXT NOT NULL,
    "ws_base_url" TEXT,
    "classification" "ExchangeCompatibilityClass" NOT NULL DEFAULT 'UNSUPPORTED',
    "health_status" "ExchangeHealthStatus" NOT NULL DEFAULT 'OFFLINE',
    "adapter_key" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "is_approved" BOOLEAN NOT NULL DEFAULT false,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "latency_ms" INTEGER,
    "rate_limit_rpm" INTEGER NOT NULL DEFAULT 600,
    "ws_max_subscriptions" INTEGER NOT NULL DEFAULT 50,
    "region_restrictions" TEXT,
    "status_reason" TEXT,
    "last_health_check_at" TIMESTAMP(3),
    "last_successful_sync_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exchange_providers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_capabilities" (
    "id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "supports_ticker" BOOLEAN NOT NULL DEFAULT false,
    "supports_24h_stats" BOOLEAN NOT NULL DEFAULT false,
    "supports_order_book" BOOLEAN NOT NULL DEFAULT false,
    "supports_recent_trades" BOOLEAN NOT NULL DEFAULT false,
    "supports_candles" BOOLEAN NOT NULL DEFAULT false,
    "supports_websocket" BOOLEAN NOT NULL DEFAULT false,
    "requires_auth" BOOLEAN NOT NULL DEFAULT false,
    "supported_intervals_json" JSONB NOT NULL DEFAULT '[]',
    "endpoint_spec_json" JSONB,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exchange_capabilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_trading_pairs" (
    "id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "normalized_symbol" TEXT NOT NULL,
    "raw_symbol" TEXT NOT NULL,
    "base_asset" TEXT NOT NULL,
    "quote_asset" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "is_staking_supported" BOOLEAN NOT NULL DEFAULT false,
    "price_precision" INTEGER NOT NULL DEFAULT 8,
    "qty_precision" INTEGER NOT NULL DEFAULT 8,
    "min_notional" DECIMAL(36,18),
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_trading_pairs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_provider_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "active_mode" "MarketSourceMode" NOT NULL DEFAULT 'PREFERRED_FALLBACK',
    "preferred_provider_slug" TEXT NOT NULL DEFAULT 'binance',
    "fallback_order_json" JSONB NOT NULL DEFAULT '["binance","coinbase","okx","bybit","kraken","gateio","bitget","kucoin","htx","bitfinex"]',
    "aggregate_enabled" BOOLEAN NOT NULL DEFAULT true,
    "aggregate_outlier_pct" DECIMAL(10,4) NOT NULL DEFAULT 5,
    "rest_sync_interval_sec" INTEGER NOT NULL DEFAULT 30,
    "candle_sync_interval_sec" INTEGER NOT NULL DEFAULT 300,
    "health_check_interval_sec" INTEGER NOT NULL DEFAULT 60,
    "discovery_interval_hours" INTEGER NOT NULL DEFAULT 24,
    "ws_reconnect_max_ms" INTEGER NOT NULL DEFAULT 30000,
    "stale_threshold_sec" INTEGER NOT NULL DEFAULT 45,
    "retention_days" INTEGER NOT NULL DEFAULT 14,
    "updated_by_admin_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exchange_provider_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_data_cache" (
    "id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "normalized_symbol" TEXT NOT NULL,
    "raw_symbol" TEXT NOT NULL,
    "last_price" DECIMAL(36,18) NOT NULL,
    "bid_price" DECIMAL(36,18),
    "ask_price" DECIMAL(36,18),
    "open_24h" DECIMAL(36,18),
    "high_24h" DECIMAL(36,18),
    "low_24h" DECIMAL(36,18),
    "change_24h_abs" DECIMAL(36,18),
    "change_24h_pct" DECIMAL(16,6),
    "volume_24h_base" DECIMAL(36,18),
    "volume_24h_quote" DECIMAL(36,18),
    "source_timestamp" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "freshness_status" "MarketFeedStatus" NOT NULL DEFAULT 'LIVE',

    CONSTRAINT "market_data_cache_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_data_history" (
    "id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "normalized_symbol" TEXT NOT NULL,
    "timeframe" TEXT NOT NULL,
    "open_time" TIMESTAMP(3) NOT NULL,
    "open_price" DECIMAL(36,18) NOT NULL,
    "high_price" DECIMAL(36,18) NOT NULL,
    "low_price" DECIMAL(36,18) NOT NULL,
    "close_price" DECIMAL(36,18) NOT NULL,
    "volume_base" DECIMAL(36,18) NOT NULL,
    "volume_quote" DECIMAL(36,18),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_data_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_sync_logs" (
    "id" UUID NOT NULL,
    "provider_id" UUID,
    "sync_type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "pairs_synced" INTEGER NOT NULL DEFAULT 0,
    "duration_ms" INTEGER NOT NULL DEFAULT 0,
    "endpoint_called" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_sync_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_health_logs" (
    "id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "health_status" "ExchangeHealthStatus" NOT NULL,
    "ws_status" "MarketFeedStatus" NOT NULL,
    "rest_status_code" INTEGER,
    "latency_ms" INTEGER,
    "error_rate_pct" DECIMAL(8,4) NOT NULL DEFAULT 0,
    "details" TEXT,
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_health_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_discovery_logs" (
    "id" UUID NOT NULL,
    "provider_slug" TEXT NOT NULL,
    "provider_name" TEXT NOT NULL,
    "docs_url" TEXT NOT NULL,
    "rest_base_url" TEXT NOT NULL,
    "ws_base_url" TEXT,
    "classification" "ExchangeCompatibilityClass" NOT NULL,
    "approval_status" "DiscoveryApprovalStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "report_json" JSONB NOT NULL,
    "failure_reason" TEXT,
    "reviewed_by_admin_id" UUID,
    "reviewed_at" TIMESTAMP(3),
    "discovered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_discovery_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "exchange_providers_slug_key" ON "exchange_providers"("slug");
CREATE INDEX "exchange_providers_is_enabled_is_approved_priority_idx" ON "exchange_providers"("is_enabled", "is_approved", "priority");
CREATE INDEX "exchange_providers_classification_health_status_idx" ON "exchange_providers"("classification", "health_status");

-- CreateIndex
CREATE UNIQUE INDEX "exchange_capabilities_provider_id_key" ON "exchange_capabilities"("provider_id");

-- CreateIndex
CREATE INDEX "exchange_trading_pairs_normalized_symbol_is_enabled_idx" ON "exchange_trading_pairs"("normalized_symbol", "is_enabled");
CREATE INDEX "exchange_trading_pairs_base_asset_quote_asset_idx" ON "exchange_trading_pairs"("base_asset", "quote_asset");
CREATE UNIQUE INDEX "exchange_trading_pairs_provider_id_normalized_symbol_key" ON "exchange_trading_pairs"("provider_id", "normalized_symbol");

-- CreateIndex
CREATE INDEX "market_data_cache_normalized_symbol_received_at_idx" ON "market_data_cache"("normalized_symbol", "received_at");
CREATE UNIQUE INDEX "market_data_cache_provider_id_normalized_symbol_key" ON "market_data_cache"("provider_id", "normalized_symbol");

-- CreateIndex
CREATE INDEX "market_data_history_normalized_symbol_timeframe_open_time_idx" ON "market_data_history"("normalized_symbol", "timeframe", "open_time");
CREATE UNIQUE INDEX "market_data_history_provider_id_normalized_symbol_timeframe_key" ON "market_data_history"("provider_id", "normalized_symbol", "timeframe", "open_time");

-- CreateIndex
CREATE INDEX "exchange_sync_logs_provider_id_created_at_idx" ON "exchange_sync_logs"("provider_id", "created_at");
CREATE INDEX "exchange_sync_logs_status_created_at_idx" ON "exchange_sync_logs"("status", "created_at");

-- CreateIndex
CREATE INDEX "exchange_health_logs_provider_id_checked_at_idx" ON "exchange_health_logs"("provider_id", "checked_at");

-- CreateIndex
CREATE INDEX "exchange_discovery_logs_provider_slug_discovered_at_idx" ON "exchange_discovery_logs"("provider_slug", "discovered_at");
CREATE INDEX "exchange_discovery_logs_approval_status_discovered_at_idx" ON "exchange_discovery_logs"("approval_status", "discovered_at");

-- AddForeignKey
ALTER TABLE "exchange_capabilities" ADD CONSTRAINT "exchange_capabilities_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "exchange_providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "exchange_trading_pairs" ADD CONSTRAINT "exchange_trading_pairs_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "exchange_providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "market_data_cache" ADD CONSTRAINT "market_data_cache_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "exchange_providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "market_data_history" ADD CONSTRAINT "market_data_history_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "exchange_providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "exchange_sync_logs" ADD CONSTRAINT "exchange_sync_logs_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "exchange_providers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "exchange_health_logs" ADD CONSTRAINT "exchange_health_logs_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "exchange_providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
