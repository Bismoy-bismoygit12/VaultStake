# Staking Provider Integration Contract

Adapter Interface: `apps/api/src/adapters/staking-provider/provider.interface.ts`  
Production Adapter: `apps/api/src/adapters/staking-provider/http-provider.adapter.ts`  
Sandbox Adapter (Dev-only): `apps/api/src/adapters/staking-provider/sandbox-provider.adapter.ts`

## Required Provider Operations

1. `submitStake`: Delegates principal to the platform-selected validator with an idempotency key.
2. `submitUnstake`: Initiates protocol unbonding and returns expected unbonding seconds.
3. `getOperationStatus`: Polls async provider/on-chain confirmation state (`PENDING | CONFIRMED | FAILED`).
4. `fetchRewardBatches`: Retrieves verified gross rewards & provider commissions for allocation and reconciliation.
5. `fetchValidatorMetrics`: Updates validator uptime, commission, and slashing health.

## Financial Rule on Timeouts

If a provider stake/unstake request times out after exchange funds have moved, the request transitions to `REQUIRES_RECONCILIATION` and notifies `OPS_FINANCE` and `SUPER_ADMIN` rather than assuming failure.
