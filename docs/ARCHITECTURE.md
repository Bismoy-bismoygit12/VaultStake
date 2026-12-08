# System Architecture

## High-Level Topology

```text
[Exchange SSO & API] <---> [apps/api (Express + Socket.IO + Prisma)] <---> [PostgreSQL]
                                      ^                                         ^
                                      | REST + Authenticated WS                 |
                                      v                                         |
                           [apps/web (Next.js App Router)]            [Staking Provider APIs]
```

## Core Design Principles

1. **Simple Frontend, Comprehensive Financial Backend**: Beginners see clear balances, net APY estimates, and guided 4-step flows; experienced users can expand validator uptime, fee splits, unbonding rules, and risk disclosures.
2. **Adapter Boundary Isolation**:
   - `IExchangeAdapter` (`apps/api/src/adapters/exchange/`)
   - `IStakingProviderAdapter` (`apps/api/src/adapters/staking-provider/`)
   - `IEmailAdapter` (`apps/api/src/adapters/email/`)
3. **Decimal-Only Math**: Financial computations use `decimal.js` (`packages/shared/src/decimal.ts`) and PostgreSQL `DECIMAL(36, 18)`.
4. **Operation State Machine**:
   `REQUESTED -> VALIDATING -> SUBMITTED -> PENDING -> CONFIRMED` (or `FAILED` / `REQUIRES_RECONCILIATION`).
5. **Real-Time Separation**: Socket.IO is strictly read-only for UI updates after DB commits.
