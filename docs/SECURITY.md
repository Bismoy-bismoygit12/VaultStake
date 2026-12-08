# Security Architecture

1. **Authentication & Sessions**:
   - No customer passwords, registration, or KYC storage inside the staking platform.
   - `HttpOnly`, `SameSite=Lax` (and `Secure=true` in production) session cookies with configurable TTL and inactivity timeout (`SESSION_INACTIVITY_MINUTES`).
   - Double-submit CSRF protection (`staking_csrf` cookie + `X-CSRF-Token` header) on cookie-authenticated mutations.
2. **Authorization & RBAC**:
   - Strict backend RBAC for `SUPER_ADMIN`, `OPS_FINANCE`, and `SUPPORT_CONTENT`.
   - Dual-person approval (`approval_requests`) enforced for APY overrides (requester cannot approve their own request).
3. **Financial Integrity**:
   - Backend recomputes all amounts, fees, and limits using `Decimal`.
   - Unique `Idempotency-Key` constraints and `SELECT ... FOR UPDATE` row locks prevent concurrent double-spend or duplicate stakes.
   - Immutable `financial_ledger_entries` and read-only `admin_audit_logs`.
4. **Cryptography & Transport**:
   - Helmet security headers, strict CORS allowlist, tiered rate limiting.
   - AES-256-GCM encryption (`apps/api/src/config/crypto.ts`) for sensitive persisted integration data.
   - Zero signing keys stored on web servers; custody remains with Exchange + HSM-backed provider.
5. **Production Safety Guard**:
   - Application refuses to start if `NODE_ENV=production` and `ADAPTER_MODE=sandbox`.
