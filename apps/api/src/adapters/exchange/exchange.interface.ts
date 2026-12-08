import { ExchangeAccountStatus, KycStatus, TransferDirection } from '@staking/shared';

export interface ExchangeSsoClaims {
  exchangeUserId: string;
  email: string;
  fullName: string;
  countryCode: string;
  kycStatus: KycStatus;
  accountStatus: ExchangeAccountStatus;
  jti: string;
  exp: number;
}

export interface ExchangeUserProfile {
  exchangeUserId: string;
  email: string;
  fullName: string;
  countryCode: string;
  kycStatus: KycStatus;
  accountStatus: ExchangeAccountStatus;
}

export interface ExchangeWalletBalance {
  ticker: string;
  availableBalance: string;
  lockedBalance: string;
}

export interface ExchangeTransferRequest {
  idempotencyKey: string;
  exchangeUserId: string;
  ticker: string;
  amount: string;
  direction: TransferDirection;
}

export interface ExchangeTransferResult {
  exchangeRef: string;
  status: 'CONFIRMED' | 'PENDING' | 'FAILED';
  failureReason?: string;
}

export interface ExchangeLedgerEntry {
  exchangeRef: string;
  exchangeUserId: string;
  ticker: string;
  direction: TransferDirection;
  amount: string;
  timestamp: string;
}

export interface IExchangeAdapter {
  readonly mode: 'sandbox' | 'production';
  getSsoRedirectUrl(state: string): string;
  verifySsoToken(token: string): Promise<ExchangeSsoClaims>;
  getUserProfile(exchangeUserId: string): Promise<ExchangeUserProfile>;
  getEligibleBalances(exchangeUserId: string, tickers: string[]): Promise<ExchangeWalletBalance[]>;
  verifyTwoFactor(exchangeUserId: string, twoFaCode: string): Promise<boolean>;
  executeInternalTransfer(req: ExchangeTransferRequest): Promise<ExchangeTransferResult>;
  fetchDailyLedgerEntries(dateIso: string): Promise<ExchangeLedgerEntry[]>;
  getDepositUrl(ticker?: string): string;
  getKycUrl(): string;
  getSupportTicketUrl(params: { exchangeUserId: string; txId?: string }): string;
}
