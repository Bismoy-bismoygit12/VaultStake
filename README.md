# Crypto Staking Platform (Exchange-Integrated)

A standalone, custodial Cryptocurrency Staking Platform built to integrate with an existing cryptocurrency exchange for SSO, KYC/country/account eligibility, wallet balances, internal transfers, 2FA step-up verification, and support ticketing.

> **Important Scope Boundary**: This project is exclusively a staking platform. It does **not** duplicate exchange trading, order books, swaps, fiat gateways, customer passwords, or separate customer wallets.

## Tech Stack

- **Frontend (`apps/web`)**: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, Recharts, Socket.IO client, EN/BN localization.
- **Backend (`apps/api`)**: Node.js, Express, TypeScript, Socket.IO, Prisma ORM, PostgreSQL, Zod, Pino, Swagger/OpenAPI.
- **Shared (`packages/shared`)**: Decimal-safe arithmetic (`decimal.js`), shared enums, Zod schemas, Socket.IO event constants, EN/BN dictionaries.

## Quick Start (Local Development with Sandbox Adapters)

1. Copy `.env.example` to `.env` and set your PostgreSQL `DATABASE_URL`.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Generate Prisma client, apply migrations, and seed development data:
   ```bash
   npm run prisma:generate
   npm run prisma:migrate
   npm run prisma:seed
   ```
4. Start both API (`:4000`) and Web (`:3000`):
   ```bash
   npm run dev
   ```
5. Run tests and typecheck:
   ```bash
   npm run typecheck
   npm test
   ```

> **Sandbox Notice**: `ADAPTER_MODE=sandbox` is for local development only. Startup fails automatically if `NODE_ENV=production` and `ADAPTER_MODE=sandbox`.

## Documentation Index

- [ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md)
- [API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md)
- [SOCKET_EVENTS.md](docs/SOCKET_EVENTS.md)
- [EXCHANGE_INTEGRATION.md](docs/EXCHANGE_INTEGRATION.md)
- [STAKING_PROVIDER_INTEGRATION.md](docs/STAKING_PROVIDER_INTEGRATION.md)
- [SECURITY.md](docs/SECURITY.md)
- [DEPLOYMENT.md](docs/DEPLOYMENT.md)
- [DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md)
