# REST API Documentation

Base URL: `/api/v1` (Interactive OpenAPI/Swagger UI available at `/api/docs`).

## User & Public Endpoints

| Domain | Endpoints |
|---|---|
| **Auth / SSO** | `GET /auth/sso/login`, `POST /auth/sso/callback`, `GET /auth/session`, `POST /auth/logout` |
| **Account** | `GET /account/me`, `POST /account/terms-acceptance`, `PATCH /account/preferences`, `POST /account/onboarding/complete` |
| **Dashboard** | `GET /dashboard/summary`, `GET /dashboard/rewards-chart?range=7d\|1m\|1y\|all` |
| **Assets** | `GET /assets`, `GET /assets/:id`, `POST /assets/:id/calculate` |
| **Staking** | `POST /staking/quote`, `POST /staking/stake` (`Idempotency-Key` + 2FA), `POST /staking/positions/:id/unstake` (`Idempotency-Key` + 2FA) |
| **Positions** | `GET /positions?tab=active\|history`, `GET /positions/:id` |
| **Rewards** | `GET /rewards/summary`, `GET /rewards/history?grouping=daily\|monthly\|yearly` |
| **Balances** | `GET /balances` (5 distinct buckets per asset) |
| **Transactions** | `GET /transactions`, `GET /transactions/:id`, `GET /transactions/export.csv` |
| **Notifications** | `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all`, `PUT /notifications/preferences` |
| **CMS & Public** | `GET /cms/pages/:slug`, `GET /cms/help`, `GET /cms/faq`, `GET /cms/announcements`, `GET /cms/transparency` |
| **Webhooks (HMAC)** | `POST /webhooks/provider` (`X-Provider-Signature`), `POST /webhooks/exchange` (`X-Exchange-Signature`) |

## Admin Endpoints (`/api/v1/admin/*`)

Protected by `requireAdminAuth` and `requireAdminRole(SUPER_ADMIN | OPS_FINANCE | SUPPORT_CONTENT)`:
- `GET /admin/dashboard`, `GET /admin/users/lookup`, `POST/DELETE /admin/users/:id/restrict`
- `GET/PATCH /admin/assets`, `GET/POST /admin/apy/override-requests`, `POST /admin/apy/override-requests/:id/review`
- `GET /admin/validators`, `PATCH /admin/validators/:id/delegations`
- `GET /admin/operations`, `POST /admin/operations/:id/retry`
- `POST /admin/rewards/sync`, `GET/POST /admin/reconciliation/rewards`, `GET/POST /admin/reconciliation/ledger`
- `GET /admin/reports/export.csv`, `GET /admin/cms/overview`, `PUT /admin/cms/pages/:slug`, `POST /admin/cms/announcements`, `POST/PATCH /admin/cms/maintenance`
- `GET/POST /admin/countries/restricted`, `GET /admin/roles`, `GET /admin/audit-logs`
