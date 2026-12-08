# Database Schema

Defined in `apps/api/prisma/schema.prisma` for PostgreSQL.

## Financial Precision & Integrity Rules

- Crypto quantities use `DECIMAL(36, 18)`.
- USD valuations use `DECIMAL(18, 2)` or `DECIMAL(18, 8)`.
- Idempotency keys (`staking_requests.idempotency_key`, `unstaking_requests.idempotency_key`, `internal_transfers.idempotency_key`) are enforced via `UNIQUE` constraints.
- `financial_ledger_entries` and `admin_audit_logs` are append-only.
- Position modifications run inside ACID `$transaction` blocks with `SELECT ... FOR UPDATE` row locking.

## Table Groups

1. **Identity & Integration**: `exchange_user_references`, `user_eligibility_snapshots`, `sso_sessions`, `terms_acceptances`, `restricted_countries`.
2. **Staking Products**: `staking_networks`, `staking_providers`, `staking_assets`, `validators`, `apy_history`, `maintenance_events`.
3. **Positions & Lifecycle**: `staking_positions`, `staking_requests`, `unstaking_requests`, `unbonding_records`, `position_status_history`.
4. **Rewards**: `reward_records`, `reward_allocations`, `reward_reconciliation_records`.
5. **Ledger & Transfers**: `internal_transfers`, `financial_ledger_entries`, `ledger_reconciliation_records`.
6. **Transactions & Notifications**: `staking_transactions`, `transaction_status_history`, `notifications`, `notification_preferences`, `user_preferences`.
7. **Admin & CMS**: `admin_users`, `approval_requests`, `admin_audit_logs`, `cms_pages`, `help_articles`, `faq_items`, `announcements`.
