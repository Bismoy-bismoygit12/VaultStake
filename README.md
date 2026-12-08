<div align="center">

# VaultStake

**A custodial, exchange-integrated cryptocurrency staking platform**

Stake, track rewards and manage multi-chain wallets, all on top of an existing exchange account.

![Node.js](https://img.shields.io/badge/Node.js-20+-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16+-4169E1?logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-6-2D3748?logo=prisma&logoColor=white)
![Solidity](https://img.shields.io/badge/Solidity-0.8.28-363636?logo=solidity&logoColor=white)

</div>

---

## Table of contents

- [Overview](#overview)
- [Features](#features)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Sandbox login](#sandbox-login)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [Smart contracts (Sepolia testnet)](#smart-contracts-sepolia-testnet)
- [Database backups](#database-backups)
- [Documentation](#documentation)
- [Security notes](#security-notes)

---

## Overview

VaultStake is a standalone staking platform designed to plug into an existing crypto exchange. The exchange stays the source of truth for identity, KYC, balances, transfers and 2FA; VaultStake adds the staking layer on top.

> **Scope boundary:** this project is a staking platform only. It does **not** duplicate exchange trading, order books, swaps, fiat gateways, customer passwords or custodial customer wallets.

## Features

**For users**
- 🔐 Single sign-on through the exchange (OIDC), with 2FA step-up for sensitive actions
- 📈 Browse staking products and live market data, then stake and unstake
- 💰 Rewards tracking, portfolio overview and full transaction history
- 👛 Multi-chain wallet connection (EVM via wagmi/WalletConnect, Solana, Cosmos via Keplr) with universal asset discovery
- 🔔 Real-time updates over Socket.IO
- 🌐 English and Bangla (EN/BN) localization
- 🔎 Transparency page and help centre

**For admins**
- 🛠️ Admin console with its own SSO and session handling
- 📝 Built-in CMS (pages and media)
- 📧 Email gateway settings (exchange relay or SMTP)
- 🧾 Audit logs for administrative actions

**Platform**
- 🔌 Pluggable adapters for the exchange, staking provider, email and media storage, with a **sandbox mode** for local development
- 🧮 Decimal-safe arithmetic everywhere money is involved (`decimal.js`)
- ⏱️ Background jobs for market sync, health checks and asset discovery
- 📚 OpenAPI / Swagger documentation for the API

## Tech stack

| Layer | Location | Technologies |
| --- | --- | --- |
| **Web app** | `apps/web` | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, wagmi + viem, Recharts, Socket.IO client |
| **API** | `apps/api` | Node.js, Express, TypeScript, Prisma ORM, PostgreSQL, Socket.IO, Zod, Pino, Swagger |
| **Shared** | `packages/shared` | Shared enums, Zod schemas, Socket.IO event names, decimal helpers, EN/BN dictionaries |
| **Contracts** | `contracts` | Solidity 0.8.28, OpenZeppelin 5, viem, EDR-based tests (Sepolia testnet only) |
| **Database** | — | PostgreSQL 16 or newer (17 works too) |

| Service | URL |
| --- | --- |
| Web app | http://localhost:3000 |
| API | http://localhost:4000/api/v1 |

## Project structure

```text
.
├── apps/
│   ├── api/                # Express + Prisma backend (port 4000)
│   │   ├── prisma/         # Schema, migrations and seed data
│   │   ├── src/
│   │   │   ├── adapters/   # exchange, staking-provider, email, media (real + sandbox)
│   │   │   ├── modules/    # auth, staking, rewards, wallets, web3, cms, admin, ...
│   │   │   ├── jobs/       # market sync and discovery jobs
│   │   │   └── sockets/    # Socket.IO gateway
│   │   └── tests/
│   └── web/                # Next.js frontend (port 3000)
│       └── src/app/        # dashboard, staking, markets, portfolio, wallets, admin, ...
├── packages/
│   └── shared/             # Code shared by api and web
├── contracts/              # Testnet staking + token contracts (Sepolia)
├── docs/                   # Architecture, API, security and integration docs
├── scripts/                # Dev helpers, DB backup/restore
├── docker-compose.yml      # Local PostgreSQL
└── .env.example            # Template for your .env
```

## Getting started

### Prerequisites

- **Node.js** 20 or newer and **npm** 10 or newer
- **PostgreSQL** 16 or newer, installed locally or run through Docker

### 1. Clone and install

```bash
git clone https://github.com/Bismoy-bismoygit12/VaultStake.git
cd VaultStake
npm install
```

### 2. Start PostgreSQL

Use your own PostgreSQL install, or start the bundled container:

```bash
docker compose up -d
```

### 3. Configure the environment

```bash
cp .env.example .env
```

Then open `.env` and set at least `DATABASE_URL`. For local development, keep `ADAPTER_MODE=sandbox`.

### 4. Set up the database

```bash
npm run prisma:generate
npm run prisma:migrate
npm run prisma:seed
```

### 5. Run it

```bash
npm run dev
```

This frees ports 3000 and 4000 if needed, then starts the API and the web app together. Open **http://localhost:3000**.

## Sandbox login

With `ADAPTER_MODE=sandbox`, the exchange is simulated, so you can sign in without a real exchange account:

1. Go to **http://localhost:3000/sso-sandbox**
2. Sign in as the test user **`sandbox:usr_verified_001`** (a fully verified account)
3. When asked for a 2FA code, enter **`123456`**. The code `000000` simulates a failed 2FA check.

> ⚠️ Sandbox mode is for local development only. The API refuses to start when `NODE_ENV=production` and `ADAPTER_MODE=sandbox`.

## Environment variables

All variables live in a single root `.env` file. [`.env.example`](.env.example) lists every one with safe placeholder values. The main groups are:

| Group | Key variables | Purpose |
| --- | --- | --- |
| App | `NODE_ENV`, `BACKEND_PORT`, `FRONTEND_URL`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SOCKET_URL` | Ports and URLs |
| Database | `DATABASE_URL` | PostgreSQL connection string |
| Adapters | `ADAPTER_MODE` | `sandbox` for local, real adapters for production |
| User SSO | `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SSO_JWKS_URI`, ... | Exchange OIDC login |
| Sessions | `SESSION_SECRET`, `CSRF_SECRET`, `SESSION_TTL_MINUTES`, `COOKIE_*` | Session and CSRF protection |
| Exchange API | `EXCHANGE_API_BASE_URL`, `EXCHANGE_API_KEY`, `EXCHANGE_API_SECRET`, `EXCHANGE_WEBHOOK_SECRET` | Balances, transfers, 2FA, KYC |
| Staking provider | `STAKING_PROVIDER_API_URL`, `STAKING_PROVIDER_API_KEY`, `STAKING_WEBHOOK_SECRET` | Upstream staking provider |
| Admin | `ADMIN_SSO_*`, `ADMIN_JWT_SECRET`, `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD` | Admin console access |
| Media | `MEDIA_STORAGE_PROVIDER`, `MEDIA_S3_*` | CMS media storage (local or S3) |
| Email | `EMAIL_PROVIDER`, `EMAIL_FROM`, `SMTP_*` | Outgoing email |
| Wallets / chains | `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`, `ALCHEMY_API_KEY`, `ETHERSCAN_API_KEY`, `HELIUS_API_KEY` | Wallet connect and on-chain asset discovery |
| Crypto | `ENCRYPTION_KEY_HEX` | 32-byte hex key for encrypting stored data (generate your own) |
| Logging | `LOG_LEVEL`, `LOG_FORMAT` | Pino logging |

The contracts package has its own template at [`contracts/.env.example`](contracts/.env.example) (`SEPOLIA_RPC_URL`, `DEPLOYER_PRIVATE_KEY`, `ETHERSCAN_API_KEY`, token and staking parameters).

> Never commit a real `.env` file. They are already ignored by `.gitignore`.

## Scripts

Run from the repository root:

| Command | What it does |
| --- | --- |
| `npm run dev` | Start API (`:4000`) and web (`:3000`) together |
| `npm run dev:api` / `npm run dev:web` | Start only one of them |
| `npm run build` | Build shared, API and web for production |
| `npm run typecheck` | Type-check every workspace |
| `npm test` | Run all Vitest suites |
| `npm run prisma:generate` | Generate the Prisma client |
| `npm run prisma:migrate` | Apply database migrations |
| `npm run prisma:seed` | Seed development data |

## Smart contracts (Sepolia testnet)

The `contracts/` package holds an ERC-20 test token and a staking contract (`MyloraTestnetToken`, `MyloraTestnetStaking`) built on OpenZeppelin. They are meant **only for the Sepolia testnet** and must never be deployed to mainnet.

```bash
cd contracts
npm install
npm run compile
npm test
```

## Database backups

PowerShell helpers read `DATABASE_URL` from `.env`:

```powershell
./scripts/db-backup.ps1     # writes a dump into ./backups
./scripts/db-restore.ps1    # restores from a dump
```

Backups can contain sensitive data, so the `backups/` folder and `*.dump` files are git-ignored.

## Documentation

| Document | Topic |
| --- | --- |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | System architecture |
| [DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) | Database schema |
| [API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md) | REST API reference |
| [SOCKET_EVENTS.md](docs/SOCKET_EVENTS.md) | Real-time events |
| [EXCHANGE_INTEGRATION.md](docs/EXCHANGE_INTEGRATION.md) | Exchange integration |
| [MULTI_EXCHANGE_ARCHITECTURE.md](docs/MULTI_EXCHANGE_ARCHITECTURE.md) | Supporting multiple exchanges |
| [STAKING_PROVIDER_INTEGRATION.md](docs/STAKING_PROVIDER_INTEGRATION.md) | Staking provider integration |
| [SECURITY.md](docs/SECURITY.md) | Security model |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | Deployment guide |
| [DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md) | Roadmap |

## Security notes

- Secrets belong only in your local `.env`. Use long random values for `SESSION_SECRET`, `CSRF_SECRET`, `ADMIN_JWT_SECRET` and `ENCRYPTION_KEY_HEX` outside development.
- The private keys found in the test files are the public, well-known Hardhat/Anvil development keys. They hold no real funds.
- Set `COOKIE_SECURE=true` and use real adapters (`ADAPTER_MODE` not `sandbox`) in production.
