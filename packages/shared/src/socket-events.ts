import { OperationState, PositionStatus, TransactionStatus } from './enums';

export const SOCKET_ROOMS = {
  user: (userId: string) => `user:${userId}`,
  adminRole: (role: string) => `admin:${role}`,
  asset: (assetId: string) => `asset:${assetId}`,
  marketPair: (normalizedSymbol: string) => `market:${normalizedSymbol}`,
  marketAll: 'markets:all',
} as const;

export const SOCKET_NAMESPACES = {
  MARKETS: '/markets',
} as const;

export const SOCKET_EVENTS = {
  // User real-time events (read-only notifications — never mutate balances)
  STAKING_STATUS_UPDATED: 'staking.status_updated',
  UNSTAKING_STATUS_UPDATED: 'unstaking.status_updated',
  UNBONDING_PROGRESS_UPDATED: 'unbonding.progress_updated',
  REWARDS_CREDITED: 'rewards.credited',
  BALANCES_REFRESH_REQUIRED: 'balances.refresh_required',
  TRANSFER_STATUS_UPDATED: 'transfer.status_updated',
  NOTIFICATION_CREATED: 'notification.created',
  ASSET_AVAILABILITY_CHANGED: 'asset.availability_changed',
  NETWORK_MAINTENANCE_UPDATED: 'network.maintenance_updated',
  ONCHAIN_TX_UPDATED: 'onchain.tx.updated',
  WALLET_LIST_UPDATED: 'wallet.list.updated',

  // Admin real-time events
  ADMIN_OPERATION_PENDING: 'admin.operation.pending',
  ADMIN_OPERATION_FAILED: 'admin.operation.failed',
  ADMIN_UNBONDING_UPDATED: 'admin.unbonding.updated',
  ADMIN_RECONCILIATION_ALERT: 'admin.reconciliation.alert',
  ADMIN_PROVIDER_STATUS: 'admin.provider.status',
  ADMIN_DASHBOARD_TICK: 'admin.dashboard.tick',
  ADMIN_EXCHANGE_HEALTH_UPDATED: 'admin.exchange.health_updated',

  // Public live multi-exchange market events (read-only /markets namespace)
  MARKET_TICKER_UPDATED: 'market.ticker.updated',
  MARKET_FEED_STATUS_UPDATED: 'market.feed.status_updated',
} as const;

export interface StakingStatusEventPayload {
  requestId: string;
  positionId: string;
  assetId: string;
  ticker: string;
  state: OperationState;
  positionStatus: PositionStatus;
  amount: string;
  timestamp: string;
}

export interface RewardCreditedEventPayload {
  allocationId: string;
  positionId: string;
  assetId: string;
  ticker: string;
  netAmount: string;
  usdValue: string;
  timestamp: string;
}

export interface TransferStatusEventPayload {
  transferId: string;
  assetId: string;
  ticker: string;
  amount: string;
  status: TransactionStatus;
  timestamp: string;
}
