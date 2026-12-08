import { Router } from 'express';
import { TransactionStatus, TransactionType } from '@prisma/client';
import { exchangeAdapter } from '../../adapters/exchange';
import { sanitizeCsvCell } from '../../config/crypto';
import { prisma } from '../../config/prisma';
import { requireUserAuth } from '../../middleware/auth';
import { AppError } from '../../middleware/errorHandler';
import { paramStr } from '../../middleware/validate';

export const transactionsRouter = Router();

function buildTransactionWhere(userRefId: string, query: Record<string, unknown>) {
  const where: Record<string, unknown> = { userRefId };
  if (typeof query.assetId === 'string' && query.assetId) {
    where.assetId = query.assetId;
  }
  if (
    typeof query.type === 'string' &&
    Object.values(TransactionType).includes(query.type as TransactionType)
  ) {
    where.txType = query.type;
  }
  if (
    typeof query.status === 'string' &&
    Object.values(TransactionStatus).includes(query.status as TransactionStatus)
  ) {
    where.status = query.status;
  }
  if (typeof query.search === 'string' && query.search.trim()) {
    where.id = { contains: query.search.trim() };
  }
  if (typeof query.from === 'string' || typeof query.to === 'string') {
    const createdAt: Record<string, Date> = {};
    if (typeof query.from === 'string' && query.from) createdAt.gte = new Date(query.from);
    if (typeof query.to === 'string' && query.to) createdAt.lte = new Date(query.to);
    if (Object.keys(createdAt).length > 0) where.createdAt = createdAt;
  }
  return where;
}

transactionsRouter.get('/', requireUserAuth, async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20)));
    const where = buildTransactionWhere(req.userAuth!.userRefId, req.query);

    const [items, total] = await Promise.all([
      prisma.stakingTransaction.findMany({
        where,
        include: { asset: { include: { network: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.stakingTransaction.count({ where }),
    ]);

    res.json({
      success: true,
      data: {
        items: items.map((t) => ({
          id: t.id,
          createdAt: t.createdAt.toISOString(),
          txType: t.txType,
          assetId: t.assetId,
          ticker: t.asset.ticker,
          assetName: t.asset.name,
          amount: t.amount.toString(),
          fee: t.fee.toString(),
          status: t.status,
          positionId: t.positionId,
          blockchainTxHash: t.blockchainTxHash,
          explorerUrl: t.blockchainTxHash
            ? t.asset.network.explorerTxUrlTemplate.replace('{txHash}', t.blockchainTxHash)
            : null,
          exchangeRef: t.exchangeRef,
        })),
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      },
    });
  } catch (err) {
    next(err);
  }
});

transactionsRouter.get('/export.csv', requireUserAuth, async (req, res, next) => {
  try {
    const where = buildTransactionWhere(req.userAuth!.userRefId, req.query);
    const items = await prisma.stakingTransaction.findMany({
      where,
      include: { asset: true },
      orderBy: { createdAt: 'desc' },
      take: 2000,
    });

    const header = 'Transaction ID,Date,Type,Asset,Amount,Fee,Status,Blockchain Hash,Exchange Ref\n';
    const rows = items
      .map((t) =>
        [
          t.id,
          t.createdAt.toISOString(),
          t.txType,
          t.asset.ticker,
          t.amount.toString(),
          t.fee.toString(),
          t.status,
          t.blockchainTxHash ?? '',
          t.exchangeRef ?? '',
        ]
          .map((cell) => sanitizeCsvCell(cell))
          .join(',')
      )
      .join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="staking-transactions.csv"');
    res.send(header + rows);
  } catch (err) {
    next(err);
  }
});

transactionsRouter.get('/:id', requireUserAuth, async (req, res, next) => {
  try {
    const tx = await prisma.stakingTransaction.findUnique({
      where: { id: paramStr(req.params.id) },
      include: {
        asset: { include: { network: true } },
        statusHistory: { orderBy: { recordedAt: 'asc' } },
      },
    });

    if (!tx || tx.userRefId !== req.userAuth!.userRefId) {
      throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found.');
    }

    res.json({
      success: true,
      data: {
        id: tx.id,
        positionId: tx.positionId,
        txType: tx.txType,
        ticker: tx.asset.ticker,
        assetName: tx.asset.name,
        amount: tx.amount.toString(),
        fee: tx.fee.toString(),
        status: tx.status,
        blockchainTxHash: tx.blockchainTxHash,
        explorerUrl: tx.blockchainTxHash
          ? tx.asset.network.explorerTxUrlTemplate.replace('{txHash}', tx.blockchainTxHash)
          : null,
        exchangeRef: tx.exchangeRef,
        statusHistory: tx.statusHistory,
        supportUrl: exchangeAdapter.getSupportTicketUrl({
          exchangeUserId: req.userAuth!.exchangeUserId,
          txId: tx.id,
        }),
        createdAt: tx.createdAt.toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
});
