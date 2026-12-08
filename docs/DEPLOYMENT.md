# Deployment Preparation Checklist

## Pre-Production Requirements

1. Set `NODE_ENV=production` and `ADAPTER_MODE=production` (sandbox adapters are blocked in production).
2. Configure production PostgreSQL with automated encrypted backups and run:
   ```bash
   npm run prisma:migrate
   ```
3. Provide verified secrets in a secrets manager (never commit `.env`):
   - `SSO_JWKS_URI`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SESSION_SECRET`, `CSRF_SECRET`
   - `EXCHANGE_API_BASE_URL`, `EXCHANGE_API_KEY`, `EXCHANGE_API_SECRET`, `EXCHANGE_WEBHOOK_SECRET`
   - `STAKING_PROVIDER_API_URL`, `STAKING_PROVIDER_API_KEY`, `STAKING_PROVIDER_API_SECRET`
   - `ADMIN_JWT_SECRET`, `ENCRYPTION_KEY_HEX` (64 hex chars), `EMAIL_API_URL`, `EMAIL_API_KEY`
4. Set `COOKIE_SECURE=true` behind HTTPS/TLS termination.
5. Run `npm audit --production`, `npm run typecheck`, `npm test`, and `npm run build` in CI before deploying.

## Incident Response

- If a ledger or reward reconciliation alert triggers (`REQUIRES_RECONCILIATION` / `ALERT`), pause affected assets via `/admin` -> Assets, inspect `AdminAuditLog` and `InternalTransfer` records, and verify external provider operation status before any manual remediation.
