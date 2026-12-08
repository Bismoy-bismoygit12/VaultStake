import crypto from 'node:crypto';
import {
  LedgerBucket,
  PositionStatus,
  RewardDestination,
  TransactionStatus,
  TransactionType,
} from '@prisma/client';
import { Decimal, SOCKET_EVENTS } from '@staking/shared';
import { stakingProviderAdapter } from '../../adapters/staking-provider';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { emitToUser } from '../../sockets';

export async function syncRewardsFromProvider(sinceIso?: string): Promise<{
  batchesProcessed: number;
  allocationsCreated: number;
}> {
  const since =
    sinceIso ?? new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const assets = await prisma.stakingAsset.findMany({ where: { isActive: true } });

  let batchesProcessed = 0;
  let allocationsCreated = 0;

  for (const asset of assets) {
    let batches;
    try {
      batches = await stakingProviderAdapter.fetchRewardBatches(asset.ticker, since);
    } catch (err) {
      logger.warn({ err, ticker: asset.ticker }, 'Failed to fetch provider reward batches');
      continue;
    }

    for (const batch of batches) {
      const existing = await prisma.rewardRecord.findUnique({
        where: { providerRewardRef: batch.providerRewardRef },
      });
      if (existing) continue;

      const grossAfterCommission = new Decimal(batch.grossAmount).minus(
        new Decimal(batch.providerFeeAmount)
      );
      if (grossAfterCommission.lte(0)) continue;

      const platformFeeRatio = new Decimal(asset.platformFeeBps).div(10000);
      const totalPlatformFee = grossAfterCommission
        .times(platformFeeRatio)
        .toDecimalPlaces(18, Decimal.ROUND_DOWN);
      const totalNetDistributed = grossAfterCommission
        .minus(totalPlatformFee)
        .toDecimalPlaces(18, Decimal.ROUND_DOWN);

      const notificationsToEmit: Array<{
        userRefId: string;
        allocationId: string;
        positionId: string;
        netAmount: string;
        usdValue: string;
      }> = [];

      let batchCommitted = false;
      try {
        await prisma.$transaction(
          async (tx) => {
            if (typeof tx.$queryRaw === 'function') {
              await tx.$queryRaw`
                SELECT id FROM staking_positions
                WHERE asset_id = ${asset.id}::uuid AND status = 'ACTIVE'
                FOR UPDATE
              `;
            }

            const activePositions = await tx.stakingPosition.findMany({
              where: {
                assetId: asset.id,
                status: PositionStatus.ACTIVE,
              },
              orderBy: { createdAt: 'asc' },
            });

            if (activePositions.length === 0) return;

            let totalStaked = new Decimal(0);
            for (const pos of activePositions) {
              totalStaked = totalStaked.plus(new Decimal(pos.stakedAmount.toString()));
            }
            if (totalStaked.lte(0)) return;

            const rewardRecord = await tx.rewardRecord.create({
              data: {
                providerRewardRef: batch.providerRewardRef,
                assetId: asset.id,
                grossAmount: batch.grossAmount,
                providerFeeAmount: batch.providerFeeAmount,
                platformFeeAmount: totalPlatformFee.toFixed(18),
                netDistributed: totalNetDistributed.toFixed(18),
                rewardPeriodStart: new Date(batch.periodStart),
                rewardPeriodEnd: new Date(batch.periodEnd),
              },
            });

            let allocatedSum = new Decimal(0);

            for (let i = 0; i < activePositions.length; i++) {
              const pos = activePositions[i]!;
              const weight = new Decimal(pos.stakedAmount.toString()).div(totalStaked);

              const posGross = grossAfterCommission
                .times(weight)
                .toDecimalPlaces(18, Decimal.ROUND_DOWN);
              const posFee = totalPlatformFee
                .times(weight)
                .toDecimalPlaces(18, Decimal.ROUND_DOWN);
              const posNet =
                i === activePositions.length - 1
                  ? totalNetDistributed.minus(allocatedSum).toDecimalPlaces(18, Decimal.ROUND_DOWN)
                  : totalNetDistributed.times(weight).toDecimalPlaces(18, Decimal.ROUND_DOWN);

              if (posNet.lte(0)) continue;
              allocatedSum = allocatedSum.plus(posNet);

              const usdVal = posNet
                .times(new Decimal(asset.referenceUsdPrice.toString()))
                .toDecimalPlaces(2, Decimal.ROUND_DOWN);

              const txRef = `rew_${crypto.randomUUID().slice(0, 14)}`;

              const alloc = await tx.rewardAllocation.create({
                data: {
                  rewardRecordId: rewardRecord.id,
                  positionId: pos.id,
                  userRefId: pos.userRefId,
                  grossAmount: posGross.toFixed(18),
                  feeAmount: posFee.toFixed(18),
                  netAmount: posNet.toFixed(18),
                  usdValueAtPay: usdVal.toFixed(2),
                  txReference: txRef,
                  payoutStatus: 'PAID',
                },
              });

              const nextEarned = new Decimal(pos.totalRewardsEarned.toString())
                .plus(posNet)
                .toFixed(18);
              const nextStaked =
                asset.rewardDestination === RewardDestination.PROTOCOL_COMPOUND
                  ? new Decimal(pos.stakedAmount.toString()).plus(posNet).toFixed(18)
                  : pos.stakedAmount.toString();

              await tx.stakingPosition.update({
                where: { id: pos.id },
                data: {
                  totalRewardsEarned: nextEarned,
                  stakedAmount: nextStaked,
                },
              });

              await tx.financialLedgerEntry.createMany({
                data: [
                  {
                    userRefId: pos.userRefId,
                    assetTicker: asset.ticker,
                    bucket: LedgerBucket.REWARD,
                    deltaAmount: posNet.toFixed(18),
                    referenceType: 'RewardAllocation',
                    referenceId: alloc.id,
                    description: `Reward distributed for ${asset.ticker} position`,
                  },
                  {
                    userRefId: pos.userRefId,
                    assetTicker: asset.ticker,
                    bucket: LedgerBucket.PLATFORM_FEE,
                    deltaAmount: posFee.toFixed(18),
                    referenceType: 'RewardAllocation',
                    referenceId: alloc.id,
                    description: `Platform fee for ${asset.ticker} reward distribution`,
                  },
                ],
              });

              await tx.stakingTransaction.create({
                data: {
                  userRefId: pos.userRefId,
                  assetId: asset.id,
                  positionId: pos.id,
                  txType: TransactionType.REWARD_PAID,
                  amount: posNet.toFixed(18),
                  fee: posFee.toFixed(18),
                  status: TransactionStatus.CONFIRMED,
                  referenceEntityId: alloc.id,
                },
              });

              await tx.notification.create({
                data: {
                  userRefId: pos.userRefId,
                  category: 'REWARD',
                  titleEn: `${asset.ticker} Reward Credited`,
                  titleBn: `${asset.ticker} পুরস্কার জমা হয়েছে`,
                  bodyEn: `You received +${posNet.toFixed(6)} ${asset.ticker} ($${usdVal.toFixed(2)} USD).`,
                  bodyBn: `আপনি +${posNet.toFixed(6)} ${asset.ticker} ($${usdVal.toFixed(2)} USD) পুরস্কার পেয়েছেন।`,
                  linkUrl: `/rewards`,
                },
              });

              notificationsToEmit.push({
                userRefId: pos.userRefId,
                allocationId: alloc.id,
                positionId: pos.id,
                netAmount: posNet.toFixed(6),
                usdValue: usdVal.toFixed(2),
              });
              allocationsCreated++;
            }

            batchCommitted = true;
          },
          { timeout: 15_000 }
        );
      } catch (err: unknown) {
        if ((err as { code?: string })?.code === 'P2002') {
          continue;
        }
        throw err;
      }

      if (!batchCommitted) continue;

      for (const n of notificationsToEmit) {
        emitToUser(n.userRefId, SOCKET_EVENTS.REWARDS_CREDITED, {
          allocationId: n.allocationId,
          positionId: n.positionId,
          assetId: asset.id,
          ticker: asset.ticker,
          netAmount: n.netAmount,
          usdValue: n.usdValue,
          timestamp: new Date().toISOString(),
        });
      }

      batchesProcessed++;
    }
  }

  return { batchesProcessed, allocationsCreated };
}
