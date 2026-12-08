import http from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './config/prisma';
import { startBackgroundJobs, stopBackgroundJobs } from './jobs';
import { exchangeManager } from './modules/market-data/exchange-manager';
import { marketWebSocketManager } from './modules/market-data/market-websocket.manager';
import { bootstrapMultiChainCatalog } from './modules/web3/chain-bootstrap.service';
import { initSocketServer } from './sockets';

async function bootstrap() {
  const app = createApp();
  const httpServer = http.createServer(app);
  initSocketServer(httpServer);
  await bootstrapMultiChainCatalog();
  await exchangeManager.bootstrap();
  startBackgroundJobs();

  httpServer.listen(env.BACKEND_PORT, () => {
    logger.info(
      { port: env.BACKEND_PORT, adapterMode: env.ADAPTER_MODE },
      'Crypto Staking API server listening'
    );
  });

  const shutdown = async () => {
    logger.info('Shutting down staking API gracefully...');
    stopBackgroundJobs();
    marketWebSocketManager.stopAll();
    httpServer.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

bootstrap().catch((err) => {
  logger.fatal({ err }, 'Failed to start staking API server');
  process.exit(1);
});
