import pino from 'pino';
import { env } from './env';

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-csrf-token"]',
      'req.headers["x-webhook-signature"]',
      'req.headers["x-signature"]',
      '*.twoFaCode',
      '*.apiSecret',
      '*.apiKey',
      '*.clientSecret',
      '*.smtpPass',
      '*.password',
      '*.newPassword',
      '*.currentPassword',
      '*.passwordHash',
      '*.twoFaSecretEnc',
      '*.secret',
      '*.token',
    ],
    censor: '[REDACTED]',
  },
  base: {
    service: 'staking-api',
    env: env.NODE_ENV,
    adapterMode: env.ADAPTER_MODE,
  },
});
