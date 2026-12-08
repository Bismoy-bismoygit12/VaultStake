import crypto from 'node:crypto';
import { addDecimals, cmpDecimals, ExchangeAccountStatus, KycStatus, subDecimals, TransferDirection } from '@staking/shared';
import { env } from '../../config/env';
import type {
  ExchangeLedgerEntry,
  ExchangeSsoClaims,
  ExchangeTransferRequest,
  ExchangeTransferResult,
  ExchangeUserProfile,
  ExchangeWalletBalance,
  IExchangeAdapter,
} from './exchange.interface';

interface SandboxAccountState {
  profile: ExchangeUserProfile;
  balances: Record<string, string>;
}

/**
 * DEVELOPMENT-ONLY SANDBOX EXCHANGE ADAPTER.
 * Never enabled in production (blocked by env.ts guard).
 * Simulates the external exchange contract for local development & integration tests.
 */
export class SandboxExchangeAdapter implements IExchangeAdapter {
  readonly mode = 'sandbox' as const;

  private readonly accounts = new Map<string, SandboxAccountState>();
  private readonly transfers = new Map<string, ExchangeTransferResult>();
  private readonly ledger: ExchangeLedgerEntry[] = [];

  constructor() {
    this.seedPersonas();
  }

  private seedPersonas(): void {
    this.accounts.set('usr_verified_001', {
      profile: {
        exchangeUserId: 'usr_verified_001',
        email: 'alex.verified@exchange.sandbox',
        fullName: 'Alex Rivera',
        countryCode: 'BD',
        kycStatus: KycStatus.VERIFIED,
        accountStatus: ExchangeAccountStatus.ACTIVE,
      },
      balances: {
        ETH: '4.500000000000000000',
        SOL: '120.000000000000000000',
        DOT: '450.000000000000000000',
        ATOM: '210.000000000000000000',
      },
    });

    this.accounts.set('usr_pending_kyc_002', {
      profile: {
        exchangeUserId: 'usr_pending_kyc_002',
        email: 'sam.pending@exchange.sandbox',
        fullName: 'Samira Chowdhury',
        countryCode: 'BD',
        kycStatus: KycStatus.PENDING,
        accountStatus: ExchangeAccountStatus.ACTIVE,
      },
      balances: {
        ETH: '1.250000000000000000',
        SOL: '25.000000000000000000',
      },
    });

    this.accounts.set('usr_restricted_country_003', {
      profile: {
        exchangeUserId: 'usr_restricted_country_003',
        email: 'restricted.region@exchange.sandbox',
        fullName: 'Jordan Vance',
        countryCode: 'KP',
        kycStatus: KycStatus.VERIFIED,
        accountStatus: ExchangeAccountStatus.ACTIVE,
      },
      balances: {
        ETH: '2.000000000000000000',
      },
    });

    this.accounts.set('usr_suspended_004', {
      profile: {
        exchangeUserId: 'usr_suspended_004',
        email: 'suspended.acct@exchange.sandbox',
        fullName: 'Maya Patel',
        countryCode: 'SG',
        kycStatus: KycStatus.VERIFIED,
        accountStatus: ExchangeAccountStatus.SUSPENDED,
      },
      balances: {
        SOL: '50.000000000000000000',
      },
    });
  }

  getSsoRedirectUrl(state: string): string {
    const params = new URLSearchParams({
      state,
      sandbox: 'true',
      callback: env.SSO_CALLBACK_URL,
    });
    return `${env.FRONTEND_URL}/sso-sandbox?${params.toString()}`;
  }

  async verifySsoToken(token: string): Promise<ExchangeSsoClaims> {
    // Format in sandbox: "sandbox:<exchangeUserId>" or a raw persona ID
    const cleanId = token.startsWith('sandbox:') ? token.slice('sandbox:'.length) : token;
    const acct = this.accounts.get(cleanId);
    if (!acct) {
      throw new Error('Invalid sandbox SSO token');
    }
    return {
      ...acct.profile,
      jti: `sbx_jti_${crypto.randomUUID()}`,
      exp: Math.floor(Date.now() / 1000) + 300,
    };
  }

  async getUserProfile(exchangeUserId: string): Promise<ExchangeUserProfile> {
    const acct = this.accounts.get(exchangeUserId);
    if (!acct) {
      throw new Error(`Sandbox exchange user not found: ${exchangeUserId}`);
    }
    return { ...acct.profile };
  }

  async getEligibleBalances(
    exchangeUserId: string,
    tickers: string[]
  ): Promise<ExchangeWalletBalance[]> {
    const acct = this.accounts.get(exchangeUserId);
    if (!acct) {
      return tickers.map((ticker) => ({
        ticker,
        availableBalance: '0.000000000000000000',
        lockedBalance: '0.000000000000000000',
      }));
    }
    return tickers.map((ticker) => ({
      ticker,
      availableBalance: acct.balances[ticker] ?? '0.000000000000000000',
      lockedBalance: '0.000000000000000000',
    }));
  }

  async verifyTwoFactor(_exchangeUserId: string, twoFaCode: string): Promise<boolean> {
    // In sandbox, '123456' (or any 6-digit code except '000000') succeeds; '000000' simulates 2FA failure.
    return /^\d{6}$/.test(twoFaCode) && twoFaCode !== '000000';
  }

  async executeInternalTransfer(req: ExchangeTransferRequest): Promise<ExchangeTransferResult> {
    const existing = this.transfers.get(req.idempotencyKey);
    if (existing) {
      return existing;
    }

    const acct = this.accounts.get(req.exchangeUserId);
    if (!acct) {
      return {
        exchangeRef: `sbx_err_${crypto.randomUUID()}`,
        status: 'FAILED',
        failureReason: 'Exchange account not found',
      };
    }

    const currentBal = acct.balances[req.ticker] ?? '0.000000000000000000';

    if (req.direction === TransferDirection.EXCHANGE_TO_STAKING) {
      if (cmpDecimals(currentBal, req.amount) < 0) {
        const failed: ExchangeTransferResult = {
          exchangeRef: `sbx_fail_${crypto.randomUUID()}`,
          status: 'FAILED',
          failureReason: 'Insufficient exchange wallet balance',
        };
        this.transfers.set(req.idempotencyKey, failed);
        return failed;
      }
      acct.balances[req.ticker] = subDecimals(currentBal, req.amount);
    } else {
      acct.balances[req.ticker] = addDecimals(currentBal, req.amount);
    }

    const exchangeRef = `sbx_exref_${crypto.randomUUID().slice(0, 12)}`;
    const result: ExchangeTransferResult = {
      exchangeRef,
      status: 'CONFIRMED',
    };
    this.transfers.set(req.idempotencyKey, result);
    this.ledger.push({
      exchangeRef,
      exchangeUserId: req.exchangeUserId,
      ticker: req.ticker,
      direction: req.direction,
      amount: req.amount,
      timestamp: new Date().toISOString(),
    });

    return result;
  }

  async fetchDailyLedgerEntries(dateIso: string): Promise<ExchangeLedgerEntry[]> {
    return this.ledger.filter((entry) => entry.timestamp.startsWith(dateIso));
  }

  getDepositUrl(ticker?: string): string {
    return ticker
      ? `${env.EXCHANGE_DEPOSIT_URL}?asset=${encodeURIComponent(ticker)}`
      : env.EXCHANGE_DEPOSIT_URL;
  }

  getKycUrl(): string {
    return env.EXCHANGE_KYC_URL;
  }

  getSupportTicketUrl(params: { exchangeUserId: string; txId?: string }): string {
    const q = new URLSearchParams({
      category: 'staking',
      userId: params.exchangeUserId,
    });
    if (params.txId) q.set('transactionId', params.txId);
    return `${env.EXCHANGE_SUPPORT_TICKET_URL}?${q.toString()}`;
  }
}
