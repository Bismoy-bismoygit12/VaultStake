import Decimal from 'decimal.js';
import {
  AdminRoleType,
  ChainEcosystem,
  OnChainTxAction,
  OnChainTxMonitorStatus,
  PositionStatus,
  TransactionStatus,
  TransactionType,
} from '@prisma/client';
import { SOCKET_EVENTS } from '@staking/shared';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { AppError } from '../../middleware/errorHandler';
import { emitToAdminRoles, emitToUser } from '../../sockets';
import { getChainAdapter } from './chain-adapter';
import { normalizeChainAddress } from '../auth/wallet-auth.service';
import { getActiveRpcUrlForNetwork, withRpcFailover } from './chain-bootstrap.service';

export async function recordSubmittedOnChainTx(params: {
  userRefId: string;
  networkId: string;
  assetId: string;
  poolId?: string | null;
  walletAddress: string;
  txHash: string;
  actionType: OnChainTxAction;
  amount: string;
}) {
  const network = await prisma.stakingNetwork.findUnique({ where: { id: params.networkId } });
  if (!network) throw new AppError(404, 'NETWORK_NOT_FOUND', 'Blockchain network not found.');

  const asset = await prisma.stakingAsset.findUnique({ where: { id: params.assetId } });
  if (!asset) throw new AppError(404, 'TOKEN_NOT_FOUND', 'Token not found.');

  // Verify the submitted wallet belongs to this authenticated user
  const { normalized: normalizedAddr } = normalizeChainAddress(
    params.walletAddress,
    network.networkType
  );

  const ownedWallet = await prisma.userWallet.findFirst({
    where: {
      userRefId: params.userRefId,
      chainType: network.networkType,
      address: normalizedAddr,
    },
  });

  if (!ownedWallet) {
    throw new AppError(
      403,
      'WALLET_OWNERSHIP_REQUIRED',
      'Submitted wallet address must be cryptographically linked to your account.',
    );
  }

  // Enforce split permission rules (maintaining exit & claim access even if network/token paused)
  if (params.actionType === 'STAKE') {
    if (network.isUnderMaintenance || network.status === 'INACTIVE' || network.status === 'DEPRECATED') {
      throw new AppError(400, 'NETWORK_STAKING_UNAVAILABLE', 'New staking is currently paused on this network.');
    }
    if (!asset.allowNewStaking || asset.tokenStatus !== 'ACTIVE') {
      throw new AppError(400, 'TOKEN_STAKING_DISABLED', 'New staking is disabled for this token.');
    }
  } else if (params.actionType === 'UNSTAKE' && !asset.allowUnstaking) {
    throw new AppError(400, 'TOKEN_UNSTAKE_DISABLED', 'Unstaking is disabled for this token.');
  } else if (params.actionType === 'CLAIM' && !asset.allowRewardClaim) {
    throw new AppError(400, 'TOKEN_CLAIM_DISABLED', 'Reward claiming is disabled for this token.');
  }

  const monitor = await prisma.transactionMonitoring.upsert({
    where: {
      networkId_txHash: {
        networkId: params.networkId,
        txHash: params.txHash.trim(),
      },
    },
    update: {},
    create: {
      userRefId: params.userRefId,
      networkId: params.networkId,
      assetId: params.assetId,
      poolId: params.poolId ?? null,
      walletAddress: ownedWallet.checksumAddress,
      txHash: params.txHash.trim(),
      actionType: params.actionType,
      amount: new Decimal(params.amount).toFixed(),
      status: OnChainTxMonitorStatus.SUBMITTED,
    },
  });

  emitToUser(params.userRefId, SOCKET_EVENTS.ONCHAIN_TX_UPDATED, {
    id: monitor.id,
    txHash: monitor.txHash,
    status: monitor.status,
    actionType: monitor.actionType,
  });

  // Trigger an immediate verification check asynchronously without trusting frontend state
  void verifySingleTransaction(monitor.id).catch((err) => {
    logger.debug({ err, txId: monitor.id }, 'Initial async tx verification pass deferred');
  });

  return monitor;
}

export async function verifySingleTransaction(txMonitorId: string): Promise<void> {
  const tx = await prisma.transactionMonitoring.findUnique({
    where: { id: txMonitorId },
    include: {
      network: true,
      asset: true,
      pool: true,
    },
  });
  if (!tx) return;
  if (
    tx.status === 'CONFIRMED' ||
    tx.status === 'FAILED' ||
    tx.status === 'REPLACED' ||
    tx.status === 'EXPIRED'
  ) {
    return;
  }

  const fallbackUrl = await getActiveRpcUrlForNetwork(tx.networkId);
  if (!fallbackUrl) return;

  const adapter = getChainAdapter(tx.network.networkType);
  const receipt = await withRpcFailover(tx.networkId, (rpcUrl) =>
    adapter.verifyTransactionReceipt(rpcUrl, tx.txHash, tx.network.confirmationsRequired)
  ).catch(() =>
    adapter.verifyTransactionReceipt(fallbackUrl, tx.txHash, tx.network.confirmationsRequired)
  );

  // Expire mempool transactions unseen after 45 minutes
  if (!receipt.found && Date.now() - tx.submittedAt.getTime() > 45 * 60 * 1000) {
    await prisma.transactionMonitoring.update({
      where: { id: tx.id },
      data: {
        status: 'EXPIRED',
        errorReason: 'Transaction not observed on RPC within 45-minute window',
      },
    });
    emitToUser(tx.userRefId, SOCKET_EVENTS.ONCHAIN_TX_UPDATED, {
      id: tx.id,
      txHash: tx.txHash,
      status: 'EXPIRED',
    });
    return;
  }

  if (!receipt.found && tx.status === 'SUBMITTED') {
    await prisma.transactionMonitoring.update({
      where: { id: tx.id },
      data: { status: 'PENDING' },
    });
    return;
  }

  if (receipt.events.length > 0 && receipt.blockNumber !== null) {
    for (const ev of receipt.events) {
      await prisma.blockchainEvent.upsert({
        where: {
          networkId_txHash_logIndex: {
            networkId: tx.networkId,
            txHash: tx.txHash,
            logIndex: ev.logIndex,
          },
        },
        update: {},
        create: {
          networkId: tx.networkId,
          txHash: tx.txHash,
          logIndex: ev.logIndex,
          eventName: ev.eventName,
          contractAddress: ev.contractAddress,
          decodedJson: ev.decodedJson as object,
          blockNumber: receipt.blockNumber,
        },
      });
    }
  }

  const nextStatus: OnChainTxMonitorStatus =
    receipt.status === 'CONFIRMED'
      ? 'CONFIRMED'
      : receipt.status === 'FAILED'
        ? 'FAILED'
        : 'PENDING';

  await prisma.transactionMonitoring.update({
    where: { id: tx.id },
    data: {
      status: nextStatus,
      confirmations: receipt.confirmations,
      blockNumber: receipt.blockNumber,
      gasUsed: receipt.gasUsed,
      feePaid: receipt.feePaidNative,
      errorReason: receipt.errorReason,
      confirmedAt: nextStatus === 'CONFIRMED' ? new Date() : null,
    },
  });

  if (nextStatus === 'CONFIRMED') {
    await applyVerifiedTransactionEffects(tx.id);
  }

  emitToUser(tx.userRefId, SOCKET_EVENTS.ONCHAIN_TX_UPDATED, {
    id: tx.id,
    txHash: tx.txHash,
    status: nextStatus,
    confirmations: receipt.confirmations,
    blockNumber: receipt.blockNumber?.toString() ?? null,
  });

  emitToAdminRoles(
    [AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE],
    SOCKET_EVENTS.ADMIN_DASHBOARD_TICK,
    { txId: tx.id, status: nextStatus },
  );
}

async function applyVerifiedTransactionEffects(txMonitorId: string): Promise<void> {
  const eventsToEmit: Array<{ userRefId: string; event: string; payload: unknown }> = [];

  await prisma.$transaction(async (pTx) => {
    await pTx.$queryRaw`
      SELECT id FROM transaction_monitoring WHERE id = ${txMonitorId}::uuid FOR UPDATE
    `;

    const tx = await pTx.transactionMonitoring.findUnique({
      where: { id: txMonitorId },
      include: { asset: true, network: true },
    });
    if (!tx || tx.status !== 'CONFIRMED') return;

    // Idempotency check inside locked transaction via StakingTransaction referenceEntityId
    const alreadyApplied = await pTx.stakingTransaction.findFirst({
      where: { referenceEntityId: tx.id },
    });
    if (alreadyApplied) return;

    if (tx.actionType === 'APPROVE') {
      return;
    }

    // Ensure asset has a validator reference for position linking
    let validator = await pTx.validator.findFirst({
      where: { networkId: tx.networkId },
    });
    if (!validator) {
      const provider = await pTx.stakingProvider.findFirst();
      if (provider) {
        validator = await pTx.validator.create({
          data: {
            networkId: tx.networkId,
            providerId: provider.id,
            name: `${tx.network.name} Protocol Validator`,
            operatorAddress: tx.poolId ?? `${tx.network.code}_PROTOCOL_CONTRACT`,
            uptimePct: '99.95',
            commissionBps: 0,
          },
        });
      }
    }
    if (!validator) return;

    if (tx.actionType === 'STAKE') {
      let position = await pTx.stakingPosition.findFirst({
        where: {
          userRefId: tx.userRefId,
          assetId: tx.assetId,
          status: { in: [PositionStatus.ACTIVE, PositionStatus.UNBONDING] },
        },
      });
      if (!position) {
        position = await pTx.stakingPosition.create({
          data: {
            userRefId: tx.userRefId,
            assetId: tx.assetId,
            validatorId: validator.id,
            stakedAmount: tx.amount,
            status: PositionStatus.ACTIVE,
            startedAt: new Date(),
          },
        });
      } else {
        const nextStaked = new Decimal(position.stakedAmount.toString()).plus(tx.amount.toString());
        position = await pTx.stakingPosition.update({
          where: { id: position.id },
          data: { stakedAmount: nextStaked.toFixed(), status: PositionStatus.ACTIVE },
        });
      }

      await pTx.stakingTransaction.create({
        data: {
          userRefId: tx.userRefId,
          assetId: tx.assetId,
          positionId: position.id,
          txType: TransactionType.STAKE,
          amount: tx.amount,
          fee: tx.feePaid ?? '0',
          status: TransactionStatus.CONFIRMED,
          blockchainTxHash: tx.txHash,
          referenceEntityId: tx.id,
        },
      });

      eventsToEmit.push({
        userRefId: tx.userRefId,
        event: SOCKET_EVENTS.STAKING_STATUS_UPDATED,
        payload: {
          positionId: position.id,
          assetId: tx.assetId,
          txHash: tx.txHash,
          status: 'CONFIRMED',
        },
      });
    } else if (tx.actionType === 'UNSTAKE') {
      const position = await pTx.stakingPosition.findFirst({
        where: {
          userRefId: tx.userRefId,
          assetId: tx.assetId,
          status: PositionStatus.ACTIVE,
        },
      });
      if (position) {
        const cur = new Decimal(position.stakedAmount.toString());
        const amt = new Decimal(tx.amount.toString());
        const nextStaked = Decimal.max(0, cur.minus(amt));
        await pTx.stakingPosition.update({
          where: { id: position.id },
          data: {
            stakedAmount: nextStaked.toFixed(),
            status: nextStaked.eq(0) ? PositionStatus.COMPLETED : PositionStatus.ACTIVE,
            completedAt: nextStaked.eq(0) ? new Date() : null,
          },
        });
        await pTx.stakingTransaction.create({
          data: {
            userRefId: tx.userRefId,
            assetId: tx.assetId,
            positionId: position.id,
            txType: TransactionType.UNSTAKE,
            amount: tx.amount,
            fee: tx.feePaid ?? '0',
            status: TransactionStatus.CONFIRMED,
            blockchainTxHash: tx.txHash,
            referenceEntityId: tx.id,
          },
        });
      }
    } else if (tx.actionType === 'CLAIM') {
      const position = await pTx.stakingPosition.findFirst({
        where: {
          userRefId: tx.userRefId,
          assetId: tx.assetId,
        },
      });
      await pTx.stakingTransaction.create({
        data: {
          userRefId: tx.userRefId,
          assetId: tx.assetId,
          positionId: position?.id ?? null,
          txType: TransactionType.REWARD_PAID,
          amount: tx.amount,
          fee: tx.feePaid ?? '0',
          status: TransactionStatus.CONFIRMED,
          blockchainTxHash: tx.txHash,
          referenceEntityId: tx.id,
        },
      });
      if (position) {
        await pTx.rewardRecord.create({
          data: {
            providerRewardRef: `onchain:${tx.txHash}`,
            assetId: tx.assetId,
            grossAmount: tx.amount,
            providerFeeAmount: '0',
            platformFeeAmount: '0',
            netDistributed: tx.amount,
            rewardPeriodStart: tx.submittedAt,
            rewardPeriodEnd: tx.confirmedAt ?? new Date(),
            allocations: {
              create: {
                positionId: position.id,
                userRefId: tx.userRefId,
                grossAmount: tx.amount,
                feeAmount: '0',
                netAmount: tx.amount,
                usdValueAtPay: new Decimal(tx.amount.toString())
                  .times(tx.asset.referenceUsdPrice.toString())
                  .toDecimalPlaces(2)
                  .toFixed(),
                txReference: tx.txHash,
                payoutStatus: 'PAID',
              },
            },
          },
        });
      }
    }
  });

  for (const ev of eventsToEmit) {
    emitToUser(ev.userRefId, ev.event, ev.payload);
  }
}

export async function pollPendingOnChainTransactions(): Promise<number> {
  const pending = await prisma.transactionMonitoring.findMany({
    where: {
      status: { in: ['AWAITING_WALLET', 'SUBMITTED', 'PENDING'] },
    },
    orderBy: { submittedAt: 'asc' },
    take: 30,
    select: { id: true },
  });

  await Promise.allSettled(pending.map((p) => verifySingleTransaction(p.id)));
  return pending.length;
}
