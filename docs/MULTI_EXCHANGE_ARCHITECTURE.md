# MyloraStake Multi-Exchange Market Data Architecture

## Overview
MyloraStake's cryptocurrency market-data layer is organized as a **read-only, multi-exchange aggregation and routing engine** (`apps/api/src/modules/market-data/`). All trading, wallet, balance, and staking custody paths remain strictly isolated and untouched.

## Core Modules

| Component | Path | Responsibility |
|---|---|---|
| Shared Types | [`packages/shared/src/market-data.ts`](../packages/shared/src/market-data.ts) | Strict contracts for tickers, OHLCV, order books, trades, capabilities, compatibility reports |
| Socket Events | [`packages/shared/src/socket-events.ts`](../packages/shared/src/socket-events.ts) | Public read-only `/markets` Socket.IO namespace + ticker & feed status events |
| Symbol Mapper | [`apps/api/src/modules/market-data/symbol-mapper.ts`](../apps/api/src/modules/market-data/symbol-mapper.ts) | Bidirectional conversion between canonical `BASE/QUOTE` and 10 upstream conventions (`BTCUSDT`, `BTC-USDT`, `XBT/USD`, `tBTCUST`, `sBTCUSDT`, `USDT-BTC`, `SPOT_BTC_USDT`) |
| Normalizer | [`apps/api/src/modules/market-data/market-normalizer.ts`](../apps/api/src/modules/market-data/market-normalizer.ts) | Precision-safe `decimal.js` normalization, 24h delta calculation, anomaly rejection, freshness scoring (`LIVE`, `DELAYED`, `STALE`) |
| Rate Limit & Circuit Breaker | [`apps/api/src/modules/market-data/rate-limit-manager.ts`](../apps/api/src/modules/market-data/rate-limit-manager.ts) | Sliding 60-second per-provider RPM budgeting, HTTP 429 cooldowns, 5-failure exponential circuit breaker, 403/451 geo cool-off |
| Price Aggregator | [`apps/api/src/modules/market-data/market-aggregator.ts`](../apps/api/src/modules/market-data/market-aggregator.ts) | Outlier-filtered volume-weighted / median reference pricing with explicit provider provenance and exclusion audit |
| Exchange Adapters | [`apps/api/src/modules/market-data/adapters/`](../apps/api/src/modules/market-data/adapters/tier1-adapters.ts) | 21 independent adapters supporting REST tickers, batch tickers, pairs, OHLCV candles, L2 books, and WebSocket feeds |
| Exchange Registry | [`apps/api/src/modules/market-data/exchange-registry.ts`](../apps/api/src/modules/market-data/exchange-registry.ts) | Central adapter registry + catalog candidates |
| Autonomous Discovery | [`apps/api/src/modules/market-data/exchange-discovery.ts`](../apps/api/src/modules/market-data/exchange-discovery.ts) | Live REST/WS probe engine classifying exchanges and generating PostgreSQL `PENDING_REVIEW` integration reports |
| WebSocket Manager | [`apps/api/src/modules/market-data/market-websocket.manager.ts`](../apps/api/src/modules/market-data/market-websocket.manager.ts) | Long-lived `ws` clients with gzip inflation (HTX/BingX), custom heartbeats, exponential backoff reconnect, and Socket.IO `/markets` broadcast |
| Exchange Manager | [`apps/api/src/modules/market-data/exchange-manager.ts`](../apps/api/src/modules/market-data/exchange-manager.ts) | Mode router (`SINGLE`, `PREFERRED_FALLBACK`, `MULTI_COMPARISON`), DB cache, `StakingAsset.referenceUsdPrice` live syncing |

## Routing & Synchronization Flow
1. **Live Streaming Path**: `MarketWebSocketManager` connects to enabled & approved WS-capable providers -> validates frames with adapter `parseWsMessage()` -> updates in-memory ticker cache -> emits `market.ticker.updated` on `/markets` Socket.IO namespace.
2. **REST Synchronization Path**: `apps/api/src/jobs/index.ts` schedules overlap-guarded ticker sync (`30s`), health checks (`60s`), history retention cleanup, and 24-hour autonomous discovery.
3. **Public Markets API** (`/api/v1/markets`): Serves normalized market overview, single/preferred/comparison feeds, historical OHLCV (`1m`, `5m`, `15m`, `1h`, `4h`, `1d`, `1w` filtered to source-supported intervals), L2 order books, and recent trades.
4. **Super Admin Control Center** (`/admin/exchanges` & `/api/v1/admin/exchanges`): Enables/disables sources, sets priority & fallback routing policy, inspects redacted sync/health logs, runs Autonomous Discovery, and approves/rejects newly discovered exchanges before production activation.
