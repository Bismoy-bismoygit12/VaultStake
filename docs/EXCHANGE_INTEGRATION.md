# Exchange Integration Contract

Adapter Interface: `apps/api/src/adapters/exchange/exchange.interface.ts`  
Production Adapter: `apps/api/src/adapters/exchange/http-exchange.adapter.ts`  
Sandbox Adapter (Dev-only): `apps/api/src/adapters/exchange/sandbox-exchange.adapter.ts`

## Required Exchange Capabilities

1. **SSO Token Verification (`verifySsoToken`)**:
   - Validates signature via `SSO_JWKS_URI` or `SSO_JWT_SECRET`, `iss`, `aud`, `exp`, and `jti` (stored as SHA-256 hash to prevent replay).
2. **Profile & Eligibility Sync (`getUserProfile`)**:
   - Returns `exchangeUserId`, `email`, `fullName`, `countryCode`, `kycStatus`, `accountStatus`.
3. **Eligible Wallet Balances (`getEligibleBalances`)**:
   - Queries live exchange wallet balances per ticker.
4. **2FA Step-Up Verification (`verifyTwoFactor`)**:
   - Required on every stake and unstake operation.
5. **Internal Transfers (`executeInternalTransfer`)**:
   - Supports `EXCHANGE_TO_STAKING` and `STAKING_TO_EXCHANGE` with `Idempotency-Key` header and HMAC request signing (`X-Exchange-Signature`).
6. **Daily Ledger Reconciliation (`fetchDailyLedgerEntries`)**:
   - Returns exchange-side staking transfer entries for automated comparison.
7. **Exchange Wallet Integration (Module 9.7)**:
   - On the exchange wallet UI, render `"Stake and earn X%"` linking to `<STAKING_FRONTEND_URL>/explore?search=<TICKER>`.

## Pending Client Inputs

- Production SSO JWKS URI, `client_id`, `client_secret`, and callback registration.
- Internal Exchange API base URL, API key/secret, and webhook signature verification details.
