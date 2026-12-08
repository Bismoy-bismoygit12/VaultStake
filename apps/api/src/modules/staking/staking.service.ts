import {
  AdminRoleType,
  LedgerBucket,
  OperationState,
  PositionStatus,
  TransactionStatus,
  TransactionType,
  TransferDirection,
} from '@prisma/client';
import {
  addDecimals,
  calculateEstimatedRewards,
  cmpDecimals,
  SOCKET_EVENTS,
  subDecimals,
  TransferDirection as SharedTransferDirection,
} from '@staking/shared';
import { emailAdapter } from '../../adapters/email';
import { exchangeAdapter } from '../../adapters/exchange';
import { stakingProviderAdapter } from '../../adapters/staking-provider';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { AppError } from '../../middleware/errorHandler';
import { exchangeManager } from '../market-data/exchange-manager';
import { emitToAdminRoles, emitToUser } from '../../sockets';

export interface ExecuteStakeInput {
  idempotencyKey: string;
  userRefId: string;
  exchangeUserId: string;
  email: string;
  assetId: string;
  amount: string;
  twoFaCode: string;
  positionId?: string;
}

export interface ExecuteUnstakeInput {
  idempotencyKey: string;
  userRefId: string;
  exchangeUserId: string;
  email: string;
  positionId: string;
  amount: string;
  twoFaCode: string;
}

export async function getStakeQuote(params: {
  assetId: string;
  amount: string;
  exchangeUserId: string;
}) {
  const asset = await prisma.stakingAsset.findUnique({
    where: { id: params.assetId },
    include: { network: true, provider: true },
  });
  if (!asset || !asset.isActive) {
    throw new AppError(404, 'ASSET_NOT_FOUND', 'Staking asset not found.');
  }

  const validator = await prisma.validator.findFirst({
    where: {
      networkId: asset.networkId,
      providerId: asset.providerId,
      isDefault: true,
    },
  });

  const balances = await exchangeAdapter.getEligibleBalances(params.exchangeUserId, [
    asset.ticker,
  ]);
  const availableBalance = balances[0]?.availableBalance ?? '0';

  const priceMeta = exchangeManager.resolveAssetPriceMeta(asset);
  const estimate = calculateEstimatedRewards({
    principal: params.amount,
    grossApyBps: asset.grossApyBps,
    providerCommissionBps: validator?.commissionBps ?? 0,
    platformFeeBps: asset.platformFeeBps,
    durationDays: 365,
    usdPrice: priceMeta.referenceUsdPrice,
  });

  return {
    assetId: asset.id,
    ticker: asset.ticker,
    name: asset.name,
    availableBalance,
    minStake: asset.minStake.toString(),
    maxStake: asset.maxStake.toString(),
    unbondingHours: asset.unbondingHours,
    platformFeeBps: asset.platformFeeBps,
    providerCommissionBps: validator?.commissionBps ?? 0,
    estimatedGrossApyBps: asset.grossApyBps,
    estimatedNetApyBps: estimate.netApyBps,
    estimatedYearlyNetCoin: estimate.netCoin,
    estimatedYearlyNetUsd: estimate.netUsd,
    internalTransferFee: '0',
    disclaimer: 'Estimate, not guaranteed.',
  };
}

export async function executeStake(input: ExecuteStakeInput) {
  // 1. Idempotency check
  const existingReq = await prisma.stakingRequest.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: { position: true },
  });

  if (existingReq) {
    if (existingReq.userRefId !== input.userRefId) {
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key belongs to another user.');
    }
    return {
      idempotentReplay: true,
      request: existingReq,
      position: existingReq.position,
    };
  }

  // 2. Verify Exchange 2FA before any financial state changes
  const twoFaOk = await exchangeAdapter.verifyTwoFactor(input.exchangeUserId, input.twoFaCode);
  if (!twoFaOk) {
    throw new AppError(403, 'INVALID_2FA', 'Exchange 2FA verification failed.', {
      fundsMoved: false,
      operationPending: false,
    });
  }

  // 3. Load and validate asset, network, validator, and limits
  const asset = await prisma.stakingAsset.findUnique({
    where: { id: input.assetId },
    include: { network: true, provider: true },
  });
  if (!asset || !asset.isActive) {
    throw new AppError(404, 'ASSET_NOT_FOUND', 'Staking asset is unavailable.');
  }
  if (asset.isPaused) {
    throw new AppError(
      400,
      'ASSET_PAUSED',
      asset.pauseReason ?? 'New staking for this asset is currently paused.',
      { fundsMoved: false, operationPending: false }
    );
  }
  if (asset.network.isUnderMaintenance) {
    throw new AppError(
      400,
      'NETWORK_MAINTENANCE',
      asset.network.maintenanceMessage ?? 'Network is currently under maintenance.',
      { fundsMoved: false, operationPending: false }
    );
  }

  const validator = await prisma.validator.findFirst({
    where: {
      networkId: asset.networkId,
      providerId: asset.providerId,
      allowNewDelegations: true,
      isDefault: true,
    },
  });
  if (!validator || validator.healthStatus === 'SLASHED' || validator.healthStatus === 'OFFLINE') {
    throw new AppError(
      503,
      'VALIDATOR_UNAVAILABLE',
      'No healthy validator is currently accepting delegations for this asset.',
      { fundsMoved: false, operationPending: false }
    );
  }

  if (cmpDecimals(input.amount, asset.minStake.toString()) < 0) {
    throw new AppError(
      400,
      'BELOW_MIN_STAKE',
      `Minimum stake for ${asset.ticker} is ${asset.minStake.toString()} ${asset.ticker}.`,
      { fundsMoved: false, operationPending: false }
    );
  }

  if (cmpDecimals(input.amount, asset.maxStake.toString()) > 0) {
    throw new AppError(
      400,
      'ABOVE_MAX_STAKE',
      `Maximum stake for ${asset.ticker} is ${asset.maxStake.toString()} ${asset.ticker}.`,
      { fundsMoved: false, operationPending: false }
    );
  }

  // Check existing position if Stake More
  if (input.positionId) {
    const existingPos = await prisma.stakingPosition.findUnique({
      where: { id: input.positionId },
    });
    if (
      !existingPos ||
      existingPos.userRefId !== input.userRefId ||
      existingPos.assetId !== asset.id ||
      existingPos.status !== PositionStatus.ACTIVE
    ) {
      throw new AppError(
        400,
        'INVALID_POSITION_FOR_STAKE_MORE',
        'Target position must be an active position of the same asset.',
        { fundsMoved: false, operationPending: false }
      );
    }
  }

  // 4. Verify live exchange balance
  const balances = await exchangeAdapter.getEligibleBalances(input.exchangeUserId, [
    asset.ticker,
  ]);
  const availableBalance = balances[0]?.availableBalance ?? '0';
  if (cmpDecimals(availableBalance, input.amount) < 0) {
    throw new AppError(
      400,
      'INSUFFICIENT_BALANCE',
      `Insufficient ${asset.ticker} balance in your exchange wallet. Deposit on the exchange first.`,
      {
        fundsMoved: false,
        operationPending: false,
        depositUrl: exchangeAdapter.getDepositUrl(asset.ticker),
      }
    );
  }

  // 5. Create StakingRequest in VALIDATING state (unique idempotency key guards concurrency)
  const requestRecord = await prisma.stakingRequest.create({
    data: {
      idempotencyKey: input.idempotencyKey,
      userRefId: input.userRefId,
      assetId: asset.id,
      positionId: input.positionId ?? null,
      amount: input.amount,
      platformFeeBps: asset.platformFeeBps,
      state: OperationState.VALIDATING,
      twoFaVerifiedAt: new Date(),
    },
  });

  // 6. Execute internal transfer from Exchange Wallet -> Staking Custody
  let transferResult;
  try {
    transferResult = await exchangeAdapter.executeInternalTransfer({
      idempotencyKey: `xfer_${input.idempotencyKey}`,
      exchangeUserId: input.exchangeUserId,
      ticker: asset.ticker,
      amount: input.amount,
      direction: SharedTransferDirection.EXCHANGE_TO_STAKING,
    });
  } catch (err) {
    logger.error({ err, requestId: requestRecord.id }, 'Exchange internal transfer call failed');
    await prisma.stakingRequest.update({
      where: { id: requestRecord.id },
      data: {
        state: OperationState.REQUIRES_RECONCILIATION,
        failureReason: 'Exchange transfer timed out or returned ambiguous response.',
      },
    });
    emitToAdminRoles(
      [AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE],
      SOCKET_EVENTS.ADMIN_OPERATION_FAILED,
      { requestId: requestRecord.id, type: 'STAKE', reason: 'EXCHANGE_TRANSFER_AMBIGUOUS' }
    );
    throw new AppError(
      502,
      'EXCHANGE_TRANSFER_UNCERTAIN',
      'We could not confirm whether the exchange transfer completed. Do not retry blindly; operations is reconciling.',
      {
        fundsMoved: false,
        operationPending: true,
        nextStep: 'Check Transactions shortly or contact support with this request ID.',
      }
    );
  }

  if (transferResult.status === 'FAILED') {
    await prisma.stakingRequest.update({
      where: { id: requestRecord.id },
      data: {
        state: OperationState.FAILED,
        exchangeRef: transferResult.exchangeRef,
        fundsMoved: false,
        failureReason: transferResult.failureReason ?? 'Exchange internal transfer failed.',
      },
    });
    throw new AppError(
      400,
      'EXCHANGE_TRANSFER_FAILED',
      transferResult.failureReason ?? 'Exchange internal transfer was rejected.',
      { fundsMoved: false, operationPending: false }
    );
  }

  // Record confirmed/pending internal transfer & immutable ledger entry
  await prisma.$transaction(async (tx) => {
    await tx.internalTransfer.create({
      data: {
        idempotencyKey: `xfer_${input.idempotencyKey}`,
        userRefId: input.userRefId,
        assetId: asset.id,
        direction: SharedTransferDirection.EXCHANGE_TO_STAKING,
        amount: input.amount,
        exchangeRef: transferResult.exchangeRef,
        status: TransactionStatus.CONFIRMED,
      },
    });

    await tx.financialLedgerEntry.create({
      data: {
        userRefId: input.userRefId,
        assetTicker: asset.ticker,
        bucket: LedgerBucket.AVAILABLE,
        deltaAmount: `-${input.amount}`,
        referenceType: 'StakingRequest',
        referenceId: requestRecord.id,
        description: `Internal transfer from exchange wallet to staking for ${asset.ticker}`,
      },
    });

    await tx.stakingRequest.update({
      where: { id: requestRecord.id },
      data: {
        state: OperationState.SUBMITTED,
        exchangeRef: transferResult.exchangeRef,
        fundsMoved: true,
      },
    });
  });

  // 7. Submit delegation to real Staking Provider Adapter
  let providerResult;
  try {
    providerResult = await stakingProviderAdapter.submitStake({
      idempotencyKey: `prov_${input.idempotencyKey}`,
      ticker: asset.ticker,
      networkCode: asset.network.code,
      validatorAddress: validator.operatorAddress,
      amount: input.amount,
      userRefId: input.userRefId,
    });
  } catch (err) {
    logger.error({ err, requestId: requestRecord.id }, 'Staking provider timeout/error');
    await prisma.stakingRequest.update({
      where: { id: requestRecord.id },
      data: {
        state: OperationState.REQUIRES_RECONCILIATION,
        failureReason: 'Provider request timed out after internal transfer completed.',
      },
    });
    emitToAdminRoles(
      [AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE],
      SOCKET_EVENTS.ADMIN_OPERATION_FAILED,
      { requestId: requestRecord.id, type: 'STAKE', reason: 'PROVIDER_TIMEOUT' }
    );
    throw new AppError(
      504,
      'PROVIDER_TIMEOUT_RECONCILING',
      'Your funds were transferred for staking, and the provider confirmation is pending reconciliation. Please do not submit another stake.',
      {
        fundsMoved: true,
        operationPending: true,
        nextStep: 'Monitor My Staking or contact support with request ID ' + requestRecord.id,
      }
    );
  }

  if (providerResult.status === 'FAILED') {
    await prisma.stakingRequest.update({
      where: { id: requestRecord.id },
      data: {
        state: OperationState.REQUIRES_RECONCILIATION,
        providerRef: providerResult.providerRef,
        failureReason:
          providerResult.failureReason ?? 'Provider delegation failed after transfer; requires refund reconciliation.',
      },
    });
    emitToAdminRoles(
      [AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE],
      SOCKET_EVENTS.ADMIN_OPERATION_FAILED,
      { requestId: requestRecord.id, type: 'STAKE', reason: 'PROVIDER_FAILED_AFTER_TRANSFER' }
    );
    throw new AppError(
      502,
      'STAKING_PROVIDER_FAILED',
      'Staking delegation failed at the provider after internal transfer. Operations has been alerted to reconcile and return your funds.',
      { fundsMoved: true, operationPending: true }
    );
  }

  // 8. Finalize Position, Ledger, Transaction, and Notification inside an ACID transaction
  const isConfirmed = providerResult.status === 'CONFIRMED';
  const targetPosStatus = isConfirmed ? PositionStatus.ACTIVE : PositionStatus.PENDING;
  const targetOpState = isConfirmed ? OperationState.CONFIRMED : OperationState.PENDING;

  const finalized = await prisma.$transaction(async (tx) => {
    let position;
    if (input.positionId) {
      const lockedRows = await tx.$queryRaw<Array<{ id: string; staked_amount: string }>>`
        SELECT id, staked_amount::text FROM staking_positions WHERE id = ${input.positionId}::uuid FOR UPDATE
      `;
      const currentStaked = lockedRows[0]?.staked_amount ?? '0';
      position = await tx.stakingPosition.update({
        where: { id: input.positionId },
        data: {
          stakedAmount: addDecimals(currentStaked, input.amount),
        },
      });
    } else {
      position = await tx.stakingPosition.create({
        data: {
          userRefId: input.userRefId,
          assetId: asset.id,
          validatorId: validator.id,
          stakedAmount: input.amount,
          status: targetPosStatus,
          startedAt: isConfirmed ? new Date() : null,
        },
      });
      await tx.positionStatusHistory.create({
        data: {
          positionId: position.id,
          fromStatus: null,
          toStatus: targetPosStatus,
          reason: isConfirmed ? 'Stake confirmed on provider' : 'Submitted to network',
        },
      });
    }

    const updatedReq = await tx.stakingRequest.update({
      where: { id: requestRecord.id },
      data: {
        positionId: position.id,
        state: targetOpState,
        providerRef: providerResult.providerRef,
        txHash: providerResult.txHash ?? null,
      },
    });

    await tx.financialLedgerEntry.create({
      data: {
        userRefId: input.userRefId,
        assetTicker: asset.ticker,
        bucket: LedgerBucket.STAKED,
        deltaAmount: input.amount,
        referenceType: 'StakingPosition',
        referenceId: position.id,
        description: `Staked ${input.amount} ${asset.ticker} via ${validator.name}`,
      },
    });

    const txRecord = await tx.stakingTransaction.create({
      data: {
        userRefId: input.userRefId,
        assetId: asset.id,
        positionId: position.id,
        txType: TransactionType.STAKE,
        amount: input.amount,
        fee: '0',
        status: isConfirmed ? TransactionStatus.CONFIRMED : TransactionStatus.PENDING,
        blockchainTxHash: providerResult.txHash ?? null,
        exchangeRef: transferResult.exchangeRef,
        referenceEntityId: updatedReq.id,
      },
    });

    await tx.transactionStatusHistory.create({
      data: {
        transactionId: txRecord.id,
        status: txRecord.status,
        note: isConfirmed ? 'Delegation confirmed' : 'Awaiting network confirmation',
      },
    });

    await tx.notification.create({
      data: {
        userRefId: input.userRefId,
        category: 'STAKING',
        titleEn: `${asset.ticker} Stake ${isConfirmed ? 'Confirmed' : 'Submitted'}`,
        titleBn: `${asset.ticker} স্টেকিং ${isConfirmed ? 'নিশ্চিত হয়েছে' : 'জমা দেওয়া হয়েছে'}`,
        bodyEn: `Your stake of ${input.amount} ${asset.ticker} is now ${targetPosStatus.toLowerCase()}.`,
        bodyBn: `আপনার ${input.amount} ${asset.ticker} স্টেক এখন ${targetPosStatus} অবস্থায় আছে।`,
        linkUrl: `/positions/${position.id}`,
      },
    });

    return { request: updatedReq, position, transaction: txRecord };
  });

  // 9. Email & Socket.IO real-time notifications (post-commit only)
  void emailAdapter
    .send({
      to: input.email,
      subject: `Stake Confirmed: ${input.amount} ${asset.ticker}`,
      html: `<p>Your stake of <strong>${input.amount} ${asset.ticker}</strong> is ${targetPosStatus}.</p>`,
      text: `Your stake of ${input.amount} ${asset.ticker} is ${targetPosStatus}.`,
      eventType: 'STAKE_CONFIRMED',
    })
    .catch((e) => logger.warn({ e }, 'Failed to send stake email'));

  emitToUser(input.userRefId, SOCKET_EVENTS.STAKING_STATUS_UPDATED, {
    requestId: finalized.request.id,
    positionId: finalized.position.id,
    assetId: asset.id,
    ticker: asset.ticker,
    state: finalized.request.state,
    positionStatus: finalized.position.status,
    amount: input.amount,
    timestamp: new Date().toISOString(),
  });
  emitToUser(input.userRefId, SOCKET_EVENTS.BALANCES_REFRESH_REQUIRED, { ticker: asset.ticker });

  return {
    idempotentReplay: false,
    ...finalized,
  };
}

export async function executeUnstake(input: ExecuteUnstakeInput) {
  // 1. Idempotency check
  const existingReq = await prisma.unstakingRequest.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: { position: true, unbondingRecord: true },
  });
  if (existingReq) {
    if (existingReq.userRefId !== input.userRefId) {
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key belongs to another user.');
    }
    return { idempotentReplay: true, request: existingReq, position: existingReq.position };
  }

  // 2. Verify Exchange 2FA
  const twoFaOk = await exchangeAdapter.verifyTwoFactor(input.exchangeUserId, input.twoFaCode);
  if (!twoFaOk) {
    throw new AppError(403, 'INVALID_2FA', 'Exchange 2FA verification failed.', {
      fundsMoved: false,
      operationPending: false,
    });
  }

  // 3. Validate position ownership & amount
  const position = await prisma.stakingPosition.findUnique({
    where: { id: input.positionId },
    include: { asset: { include: { network: true } }, validator: true },
  });

  if (!position || position.userRefId !== input.userRefId) {
    throw new AppError(404, 'POSITION_NOT_FOUND', 'Staking position not found.');
  }
  if (position.status !== PositionStatus.ACTIVE) {
    throw new AppError(
      400,
      'POSITION_NOT_ACTIVE',
      `Cannot unstake a position with status ${position.status}.`,
      { fundsMoved: false, operationPending: false }
    );
  }
  if (cmpDecimals(input.amount, position.stakedAmount.toString()) > 0) {
    throw new AppError(
      400,
      'EXCEEDS_STAKED_AMOUNT',
      `Requested unstake exceeds staked balance (${position.stakedAmount.toString()} ${position.asset.ticker}).`,
      { fundsMoved: false, operationPending: false }
    );
  }

  const isPartial = cmpDecimals(input.amount, position.stakedAmount.toString()) < 0;
  if (isPartial && !position.asset.partialUnstakeAllowed) {
    throw new AppError(
      400,
      'PARTIAL_UNSTAKE_NOT_SUPPORTED',
      `${position.asset.name} requires full unstaking.`,
      { fundsMoved: false, operationPending: false }
    );
  }

  const estimatedReturnAt = new Date(
    Date.now() + position.asset.unbondingHours * 3600 * 1000
  );

  // 4. Create UnstakingRequest
  const unstakeReq = await prisma.unstakingRequest.create({
    data: {
      idempotencyKey: input.idempotencyKey,
      userRefId: input.userRefId,
      positionId: position.id,
      assetId: position.assetId,
      amount: input.amount,
      state: OperationState.SUBMITTED,
      twoFaVerifiedAt: new Date(),
      estimatedReturnAt,
    },
  });

  // 5. Submit unstake to provider
  let providerRes;
  try {
    providerRes = await stakingProviderAdapter.submitUnstake({
      idempotencyKey: `prov_unstk_${input.idempotencyKey}`,
      ticker: position.asset.ticker,
      networkCode: position.asset.network.code,
      validatorAddress: position.validator.operatorAddress,
      amount: input.amount,
      userRefId: input.userRefId,
    });
  } catch (err) {
    logger.error({ err, unstakeReqId: unstakeReq.id }, 'Provider unstake timeout/error');
    await prisma.unstakingRequest.update({
      where: { id: unstakeReq.id },
      data: {
        state: OperationState.REQUIRES_RECONCILIATION,
        failureReason: 'Provider unstake call timed out.',
      },
    });
    emitToAdminRoles(
      [AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE],
      SOCKET_EVENTS.ADMIN_OPERATION_FAILED,
      { requestId: unstakeReq.id, type: 'UNSTAKE', reason: 'PROVIDER_TIMEOUT' }
    );
    throw new AppError(
      504,
      'UNSTAKE_PROVIDER_TIMEOUT',
      'Unstake status is awaiting provider reconciliation. Please check My Staking before trying again.',
      { fundsMoved: false, operationPending: true }
    );
  }

  if (providerRes.status === 'FAILED') {
    await prisma.unstakingRequest.update({
      where: { id: unstakeReq.id },
      data: {
        state: OperationState.FAILED,
        providerRef: providerRes.providerRef,
        failureReason: providerRes.failureReason ?? 'Provider rejected unstake request.',
      },
    });
    throw new AppError(
      400,
      'UNSTAKE_FAILED',
      providerRes.failureReason ?? 'Unstake request failed at the staking provider.',
      { fundsMoved: false, operationPending: false }
    );
  }

  // 6. Lock position row & move staked -> unbonding inside transaction
  const updated = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<
      Array<{ staked_amount: string; unbonding_amount: string }>
    >`
      SELECT staked_amount::text, unbonding_amount::text
      FROM staking_positions
      WHERE id = ${position.id}::uuid
      FOR UPDATE
    `;
    const currStaked = locked[0]?.staked_amount ?? position.stakedAmount.toString();
    const currUnbonding = locked[0]?.unbonding_amount ?? position.unbondingAmount.toString();

    if (cmpDecimals(input.amount, currStaked) > 0) {
      throw new AppError(409, 'CONCURRENT_UNSTAKE_CONFLICT', 'Insufficient remaining staked balance.');
    }

    const remainingStaked = subDecimals(currStaked, input.amount);
    const nextUnbonding = addDecimals(currUnbonding, input.amount);
    const nextStatus =
      cmpDecimals(remainingStaked, '0') === 0 ? PositionStatus.UNBONDING : PositionStatus.ACTIVE;

    const updatedPosition = await tx.stakingPosition.update({
      where: { id: position.id },
      data: {
        stakedAmount: remainingStaked,
        unbondingAmount: nextUnbonding,
        status: nextStatus,
      },
    });

    if (nextStatus !== position.status) {
      await tx.positionStatusHistory.create({
        data: {
          positionId: position.id,
          fromStatus: position.status,
          toStatus: nextStatus,
          reason: 'Unstaking requested; entered network unbonding period',
        },
      });
    }

    const updatedReq = await tx.unstakingRequest.update({
      where: { id: unstakeReq.id },
      data: {
        state: OperationState.CONFIRMED,
        providerRef: providerRes.providerRef,
        txHash: providerRes.txHash ?? null,
      },
    });

    const unbondingRecord = await tx.unbondingRecord.create({
      data: {
        unstakingRequestId: updatedReq.id,
        positionId: position.id,
        userRefId: input.userRefId,
        amount: input.amount,
        estimatedReturnAt,
        status: 'UNBONDING',
      },
    });

    await tx.financialLedgerEntry.createMany({
      data: [
        {
          userRefId: input.userRefId,
          assetTicker: position.asset.ticker,
          bucket: LedgerBucket.STAKED,
          deltaAmount: `-${input.amount}`,
          referenceType: 'UnstakingRequest',
          referenceId: updatedReq.id,
          description: `Moved ${input.amount} ${position.asset.ticker} out of active stake`,
        },
        {
          userRefId: input.userRefId,
          assetTicker: position.asset.ticker,
          bucket: LedgerBucket.UNBONDING,
          deltaAmount: input.amount,
          referenceType: 'UnbondingRecord',
          referenceId: unbondingRecord.id,
          description: `Entered unbonding queue until ${estimatedReturnAt.toISOString()}`,
        },
      ],
    });

    const txRecord = await tx.stakingTransaction.create({
      data: {
        userRefId: input.userRefId,
        assetId: position.assetId,
        positionId: position.id,
        txType: TransactionType.UNSTAKE,
        amount: input.amount,
        fee: '0',
        status: TransactionStatus.CONFIRMED,
        blockchainTxHash: providerRes.txHash ?? null,
        referenceEntityId: updatedReq.id,
      },
    });

    await tx.transactionStatusHistory.create({
      data: {
        transactionId: txRecord.id,
        status: TransactionStatus.CONFIRMED,
        note: 'Unbonding period started',
      },
    });

    await tx.notification.create({
      data: {
        userRefId: input.userRefId,
        category: 'STAKING',
        titleEn: `${position.asset.ticker} Unbonding Started`,
        titleBn: `${position.asset.ticker} আনবন্ডিং শুরু হয়েছে`,
        bodyEn: `Unstaking ${input.amount} ${position.asset.ticker}. Expected return: ${estimatedReturnAt.toUTCString()}.`,
        bodyBn: `${input.amount} ${position.asset.ticker} আনস্টেক শুরু হয়েছে। আনুমানিক ফেরত: ${estimatedReturnAt.toUTCString()}।`,
        linkUrl: `/positions/${position.id}`,
      },
    });

    return { request: updatedReq, position: updatedPosition, unbondingRecord, transaction: txRecord };
  });

  void emailAdapter
    .send({
      to: input.email,
      subject: `Unstake Requested: ${input.amount} ${position.asset.ticker}`,
      html: `<p>Your unstake request for <strong>${input.amount} ${position.asset.ticker}</strong> is now unbonding. Estimated return: ${estimatedReturnAt.toUTCString()}.</p>`,
      text: `Your unstake request for ${input.amount} ${position.asset.ticker} is unbonding.`,
      eventType: 'UNSTAKE_CONFIRMED',
    })
    .catch((e) => logger.warn({ e }, 'Failed to send unstake email'));

  emitToUser(input.userRefId, SOCKET_EVENTS.UNSTAKING_STATUS_UPDATED, {
    requestId: updated.request.id,
    positionId: position.id,
    ticker: position.asset.ticker,
    amount: input.amount,
    estimatedReturnAt: estimatedReturnAt.toISOString(),
    timestamp: new Date().toISOString(),
  });

  return { idempotentReplay: false, ...updated };
}

/**
 * Automatically completes mature unbonding records and returns principal to the user's exchange wallet.
 * Never requires manual claim by the user (Module 4.11).
 */
const inFlightUnbondings = new Set<string>();

export async function processMatureUnbondings(): Promise<number> {
  const matureRecords = await prisma.unbondingRecord.findMany({
    where: {
      status: 'UNBONDING',
      estimatedReturnAt: { lte: new Date() },
    },
    include: {
      user: true,
      position: { include: { asset: true } },
    },
    take: 50,
  });

  let processedCount = 0;

  for (const rec of matureRecords) {
    if (inFlightUnbondings.has(rec.id)) {
      continue;
    }
    inFlightUnbondings.add(rec.id);
    try {
      const idempotencyKey = `return_${rec.id}`;
      const xfer = await exchangeAdapter.executeInternalTransfer({
        idempotencyKey,
        exchangeUserId: rec.user.exchangeUserId,
        ticker: rec.position.asset.ticker,
        amount: rec.amount.toString(),
        direction: SharedTransferDirection.STAKING_TO_EXCHANGE,
      });

      if (xfer.status !== 'CONFIRMED') {
        continue;
      }

      await prisma.$transaction(async (tx) => {
        const lockedPos = await tx.$queryRaw<
          Array<{ staked_amount: string; unbonding_amount: string; status: PositionStatus }>
        >`
          SELECT staked_amount::text, unbonding_amount::text, status
          FROM staking_positions
          WHERE id = ${rec.positionId}::uuid
          FOR UPDATE
        `;
        const row = lockedPos[0];
        if (!row) return;

        const remainingUnbonding = subDecimals(row.unbonding_amount, rec.amount.toString());
        const isFullyReturned =
          cmpDecimals(row.staked_amount, '0') === 0 &&
          cmpDecimals(remainingUnbonding, '0') === 0;

        await tx.stakingPosition.update({
          where: { id: rec.positionId },
          data: {
            unbondingAmount: remainingUnbonding,
            status: isFullyReturned ? PositionStatus.COMPLETED : row.status,
            completedAt: isFullyReturned ? new Date() : null,
          },
        });

        if (isFullyReturned && row.status !== PositionStatus.COMPLETED) {
          await tx.positionStatusHistory.create({
            data: {
              positionId: rec.positionId,
              fromStatus: row.status,
              toStatus: PositionStatus.COMPLETED,
              reason: 'Unbonding finished; principal automatically returned to exchange wallet',
            },
          });
        }

        const internalXfer = await tx.internalTransfer.create({
          data: {
            idempotencyKey,
            userRefId: rec.userRefId,
            assetId: rec.position.assetId,
            direction: SharedTransferDirection.STAKING_TO_EXCHANGE,
            amount: rec.amount,
            exchangeRef: xfer.exchangeRef,
            status: TransactionStatus.CONFIRMED,
          },
        });

        await tx.unbondingRecord.update({
          where: { id: rec.id, status: 'UNBONDING' },
          data: {
            status: 'COMPLETED',
            completedAt: new Date(),
            returnTransferId: internalXfer.id,
          },
        });

        await tx.financialLedgerEntry.createMany({
          data: [
            {
              userRefId: rec.userRefId,
              assetTicker: rec.position.asset.ticker,
              bucket: LedgerBucket.UNBONDING,
              deltaAmount: `-${rec.amount.toString()}`,
              referenceType: 'UnbondingRecord',
              referenceId: rec.id,
              description: `Completed unbonding for ${rec.amount.toString()} ${rec.position.asset.ticker}`,
            },
            {
              userRefId: rec.userRefId,
              assetTicker: rec.position.asset.ticker,
              bucket: LedgerBucket.RETURNED,
              deltaAmount: rec.amount.toString(),
              referenceType: 'InternalTransfer',
              referenceId: internalXfer.id,
              description: `Returned ${rec.amount.toString()} ${rec.position.asset.ticker} to exchange wallet`,
            },
          ],
        });

        await tx.stakingTransaction.create({
          data: {
            userRefId: rec.userRefId,
            assetId: rec.position.assetId,
            positionId: rec.positionId,
            txType: TransactionType.INTERNAL_TRANSFER,
            amount: rec.amount,
            fee: '0',
            status: TransactionStatus.CONFIRMED,
            exchangeRef: xfer.exchangeRef,
            referenceEntityId: internalXfer.id,
          },
        });

        await tx.notification.create({
          data: {
            userRefId: rec.userRefId,
            category: 'STAKING',
            titleEn: `${rec.position.asset.ticker} Returned to Exchange Wallet`,
            titleBn: `${rec.position.asset.ticker} এক্সচেঞ্জ ওয়ালেটে ফিরে এসেছে`,
            bodyEn: `${rec.amount.toString()} ${rec.position.asset.ticker} finished unbonding and was credited to your exchange wallet.`,
            bodyBn: `${rec.amount.toString()} ${rec.position.asset.ticker} আনবন্ডিং শেষে আপনার এক্সচেঞ্জ ওয়ালেটে জমা হয়েছে।`,
            linkUrl: `/positions/${rec.positionId}`,
          },
        });
      });

      emitToUser(rec.userRefId, SOCKET_EVENTS.BALANCES_REFRESH_REQUIRED, {
        ticker: rec.position.asset.ticker,
      });
      emitToUser(rec.userRefId, SOCKET_EVENTS.UNBONDING_PROGRESS_UPDATED, {
        unbondingId: rec.id,
        positionId: rec.positionId,
        status: 'COMPLETED',
      });

      void emailAdapter
        .send({
          to: rec.user.email,
          subject: `Assets Returned: ${rec.amount.toString()} ${rec.position.asset.ticker}`,
          html: `<p>${rec.amount.toString()} ${rec.position.asset.ticker} has returned to your exchange wallet.</p>`,
          text: `${rec.amount.toString()} ${rec.position.asset.ticker} has returned to your exchange wallet.`,
          eventType: 'ASSETS_RETURNED',
        })
        .catch(() => undefined);

      processedCount++;
    } catch (err) {
      logger.error({ err, unbondingId: rec.id }, 'Failed to process mature unbonding');
    } finally {
      inFlightUnbondings.delete(rec.id);
    }
  }

  return processedCount;
}
