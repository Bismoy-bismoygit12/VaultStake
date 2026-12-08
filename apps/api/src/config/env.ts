import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config({ override: true });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  BACKEND_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  FRONTEND_URL: z.string().url().default('http://localhost:3000'),
  API_BASE_URL: z.string().url().default('http://localhost:4000/api/v1'),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://postgres:postgres@localhost:5432/staking_platform?schema=public'),

  ADAPTER_MODE: z.enum(['sandbox', 'production']).default('sandbox'),

  // Exchange SSO & Sessions
  SSO_ISSUER: z.string().default('https://auth.exchange.example.com'),
  SSO_AUDIENCE: z.string().default('staking-platform'),
  SSO_CLIENT_ID: z.string().default('sandbox-client-id'),
  SSO_CLIENT_SECRET: z.string().default('sandbox-client-secret'),
  SSO_CALLBACK_URL: z.string().url().default('http://localhost:4000/api/v1/auth/sso/callback'),
  SSO_LOGOUT_URL: z.string().default('https://auth.exchange.example.com/logout'),
  SSO_JWKS_URI: z.string().optional(),
  SSO_JWT_SECRET: z.string().min(16).default('dev_only_sso_jwt_secret_at_least_32_chars'),

  SESSION_SECRET: z.string().min(16).default('dev_only_session_secret_at_least_32_chars'),
  SESSION_TTL_MINUTES: z.coerce.number().int().min(5).default(480),
  SESSION_INACTIVITY_MINUTES: z.coerce.number().int().min(5).default(30),
  COOKIE_SECURE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  COOKIE_DOMAIN: z.string().default('localhost'),
  CSRF_SECRET: z.string().min(16).default('dev_only_csrf_secret_at_least_32_chars'),

  // Exchange API
  EXCHANGE_API_BASE_URL: z.string().default('https://api.exchange.example.com/internal/v1'),
  EXCHANGE_API_KEY: z.string().default('sandbox-exchange-key'),
  EXCHANGE_API_SECRET: z.string().default('sandbox-exchange-secret'),
  EXCHANGE_WEBHOOK_SECRET: z.string().default('sandbox-exchange-webhook-secret'),
  EXCHANGE_DEPOSIT_URL: z.string().default('https://exchange.example.com/wallet/deposit'),
  EXCHANGE_KYC_URL: z.string().default('https://exchange.example.com/account/kyc'),
  EXCHANGE_SUPPORT_TICKET_URL: z.string().default('https://exchange.example.com/support/tickets/new'),

  // Staking Provider API
  STAKING_PROVIDER_API_URL: z.string().default('https://api.provider.example.com/v1'),
  STAKING_PROVIDER_API_KEY: z.string().default('sandbox-provider-key'),
  STAKING_PROVIDER_API_SECRET: z.string().default('sandbox-provider-secret'),
  STAKING_WEBHOOK_SECRET: z.string().default('sandbox-provider-webhook-secret'),

  // Admin Auth
  ADMIN_JWT_SECRET: z.string().min(16).default('dev_only_admin_jwt_secret_at_least_32_chars'),
  INITIAL_ADMIN_EMAIL: z.string().email().default('bismoybalaxyz@gmail.com'),
  INITIAL_ADMIN_PASSWORD: z.string().optional(),
  ADMIN_SESSION_TTL_MINUTES: z.coerce.number().int().min(15).default(480),

  // Media Storage
  MEDIA_STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
  MEDIA_PUBLIC_BASE_URL: z.string().default('http://localhost:4000/api/v1/cms/media'),
  MEDIA_S3_BUCKET: z.string().optional(),
  MEDIA_S3_REGION: z.string().default('us-east-1'),
  MEDIA_S3_ENDPOINT: z.string().optional(),
  MEDIA_S3_ACCESS_KEY: z.string().optional(),
  MEDIA_S3_SECRET_KEY: z.string().optional(),

  // Socket.IO & Email
  SOCKET_CORS_ORIGIN: z.string().default('http://localhost:3000'),
  SOCKET_PATH: z.string().default('/socket.io'),
  EMAIL_PROVIDER: z.enum(['sandbox', 'exchange_relay', 'smtp']).default('sandbox'),
  EMAIL_FROM: z.string().email().default('staking-noreply@exchange.example.com'),
  EMAIL_API_URL: z.string().optional(),
  EMAIL_API_KEY: z.string().optional(),

  // Multi-Exchange Public Market Data Infrastructure (read-only)
  MARKET_JOBS_ENABLED: z
    .string()
    .transform((v) => v !== 'false')
    .default('true'),
  MARKET_SYNC_INTERVAL_SEC: z.coerce.number().int().min(10).default(30),
  MARKET_HEALTH_INTERVAL_SEC: z.coerce.number().int().min(15).default(60),
  MARKET_DISCOVERY_INTERVAL_HOURS: z.coerce.number().int().min(1).default(24),

  // Real Blockchain Indexer Providers (optional — server-side only)
  ALCHEMY_API_KEY: z.string().trim().optional(),
  ETHERSCAN_API_KEY: z.string().trim().optional(),
  HELIUS_API_KEY: z.string().trim().optional(),
  WALLET_INDEXER_TIMEOUT_MS: z.coerce.number().int().min(2000).max(30000).default(10000),
  WALLET_SYNC_MAX_PAGES_PER_RUN: z.coerce.number().int().min(1).max(10).default(3),

  // Security & Logging
  ENCRYPTION_KEY_HEX: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/)
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

if (env.NODE_ENV === 'production' && env.ADAPTER_MODE === 'sandbox') {
  throw new Error(
    'FATAL SECURITY GUARD: ADAPTER_MODE=sandbox is strictly prohibited when NODE_ENV=production.'
  );
}

if (env.NODE_ENV === 'production') {
  if (!env.COOKIE_SECURE) {
    throw new Error(
      'FATAL SECURITY GUARD: COOKIE_SECURE=true is required when NODE_ENV=production.'
    );
  }

  const secretChecks: Array<[string, string]> = [
    ['SSO_JWT_SECRET', env.SSO_JWT_SECRET],
    ['SESSION_SECRET', env.SESSION_SECRET],
    ['CSRF_SECRET', env.CSRF_SECRET],
    ['ADMIN_JWT_SECRET', env.ADMIN_JWT_SECRET],
  ];

  for (const [name, value] of secretChecks) {
    if (value.startsWith('dev_only_') || value.length < 32) {
      throw new Error(
        `FATAL SECURITY GUARD: ${name} must be a strong, non-default secret (>= 32 chars) in production.`
      );
    }
  }

  if (env.ENCRYPTION_KEY_HEX === '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef') {
    throw new Error(
      'FATAL SECURITY GUARD: ENCRYPTION_KEY_HEX must not use the default development key in production.'
    );
  }
}
