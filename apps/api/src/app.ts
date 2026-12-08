import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { swaggerSpec } from './config/swagger';
import { verifyCsrfIfCookieAuth } from './middleware/csrf';
import { requireAdminAuth } from './middleware/adminAuth';
import { errorHandler } from './middleware/errorHandler';
import { generalRateLimiter } from './middleware/rateLimit';
import { accountRouter } from './modules/account/account.routes';
import { adminAuthRouter } from './modules/admin/admin-auth.routes';
import { adminRouter } from './modules/admin/admin.routes';
import { assetsRouter } from './modules/assets/assets.routes';
import { authRouter } from './modules/auth/auth.routes';
import { balancesRouter } from './modules/balances/balances.routes';
import { cmsRouter } from './modules/cms/cms.routes';
import { dashboardRouter } from './modules/dashboard/dashboard.routes';
import { marketsRouter } from './modules/market-data/markets.routes';
import { notificationsRouter } from './modules/notifications/notifications.routes';
import { positionsRouter } from './modules/positions/positions.routes';
import { rewardsRouter } from './modules/rewards/rewards.routes';
import { stakingRouter } from './modules/staking/staking.routes';
import { transactionsRouter } from './modules/transactions/transactions.routes';
import { walletsRouter } from './modules/wallets/wallets.routes';
import { web3Router } from './modules/web3/web3.routes';
import { webhooksRouter } from './modules/webhooks/webhooks.routes';

declare global {
  namespace Express {
    interface Request {
      rawBody?: Buffer;
    }
  }
}

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  const configuredOrigins = env.FRONTEND_URL.split(',').map((o) => o.trim());
  const allowedOrigins =
    env.NODE_ENV !== 'production'
      ? Array.from(
          new Set([
            ...configuredOrigins,
            ...configuredOrigins.map((o) => o.replace('://localhost:', '://127.0.0.1:')),
          ])
        )
      : configuredOrigins;
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    })
  );
  const captureRawBody = (
    req: express.Request,
    _res: express.Response,
    buf: Buffer
  ) => {
    req.rawBody = Buffer.from(buf);
  };
  app.use('/api/v1/admin/cms/v2/media', express.json({ limit: '4mb', verify: captureRawBody }));
  app.use(express.json({ limit: '1mb', verify: captureRawBody }));
  app.use(cookieParser());
  app.use(generalRateLimiter);

  app.get('/health', (_req, res) => {
    res.json({
      success: true,
      data: {
        status: 'ok',
        adapterMode: env.ADAPTER_MODE,
        timestamp: new Date().toISOString(),
      },
    });
  });

  if (env.NODE_ENV !== 'production') {
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
  } else {
    app.use('/api/docs', requireAdminAuth, swaggerUi.serve, swaggerUi.setup(swaggerSpec));
  }

  app.use('/api/v1/webhooks', webhooksRouter);

  // Enforce CSRF protection for cookie-authenticated user mutations
  app.use('/api/v1', verifyCsrfIfCookieAuth);

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/account', accountRouter);
  app.use('/api/v1/dashboard', dashboardRouter);
  app.use('/api/v1/assets', assetsRouter);
  app.use('/api/v1/markets', marketsRouter);
  app.use('/api/v1/wallets', walletsRouter);
  app.use('/api/v1/web3', web3Router);
  app.use('/api/v1/staking', stakingRouter);
  app.use('/api/v1/positions', positionsRouter);
  app.use('/api/v1/rewards', rewardsRouter);
  app.use('/api/v1/balances', balancesRouter);
  app.use('/api/v1/transactions', transactionsRouter);
  app.use('/api/v1/notifications', notificationsRouter);
  app.use('/api/v1/cms', cmsRouter);
  app.use('/api/v1/admin/auth', adminAuthRouter);
  app.use('/api/v1/admin', adminRouter);

  app.use(errorHandler);
  return app;
}
