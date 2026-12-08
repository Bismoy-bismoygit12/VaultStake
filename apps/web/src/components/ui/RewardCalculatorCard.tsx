'use client';

import React, { useMemo, useState } from 'react';
import { calculateEstimatedRewards } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Card } from '@/components/ui/Card';
import { Chip } from '@/components/ui/Chip';
import { GlossaryTooltip } from './GlossaryTooltip';

interface CalculatorProps {
  ticker: string;
  grossApyBps: number;
  providerCommissionBps: number;
  platformFeeBps: number;
  usdPrice: string;
  priceStatus?: string | null;
  priceSource?: string | null;
  priceSyncedAt?: string | null;
  defaultAmount?: string;
}

export function RewardCalculatorCard({
  ticker,
  grossApyBps,
  providerCommissionBps,
  platformFeeBps,
  usdPrice,
  priceStatus,
  priceSource,
  priceSyncedAt,
  defaultAmount = '10',
}: CalculatorProps) {
  const { t } = useApp();
  const [amount, setAmount] = useState(defaultAmount);
  const [days, setDays] = useState<30 | 180 | 365>(365);

  const result = useMemo(() => {
    try {
      return calculateEstimatedRewards({
        principal: amount || '0',
        grossApyBps,
        providerCommissionBps,
        platformFeeBps,
        durationDays: days,
        usdPrice,
      });
    } catch {
      return null;
    }
  }, [amount, days, grossApyBps, providerCommissionBps, platformFeeBps, usdPrice]);

  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-[var(--text)]">
          Reward Calculator ({ticker})
        </h3>
        <span className="text-xs font-medium text-[var(--primary)]">
          {t.common.estimateNotGuaranteed}
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
            Amount ({ticker})
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            className="min-h-[44px] sm:min-h-[40px] w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base sm:text-sm text-[var(--text)] tabular-nums focus:border-[var(--primary)] focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
            Horizon
          </label>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: '1 Month', val: 30 as const },
              { label: '6 Months', val: 180 as const },
              { label: '1 Year', val: 365 as const },
            ].map((opt) => (
              <Chip
                key={opt.val}
                active={days === opt.val}
                onClick={() => setDays(opt.val)}
                className="w-full"
              >
                {opt.label}
              </Chip>
            ))}
          </div>
        </div>
      </div>

      {result ? (
        <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3.5 text-xs sm:grid-cols-4">
          <div className="min-w-0">
            <p className="text-[var(--text-muted)]">Est. Gross Rewards</p>
            <p className="mt-1 break-words font-semibold tabular-nums text-[var(--text)]">
              {result.grossCoin} {ticker}
            </p>
          </div>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1 text-[var(--text-muted)]">
              <span>Applicable Fees</span>
              <GlossaryTooltip term="commission" />
            </p>
            <p className="mt-1 break-words font-semibold tabular-nums text-[var(--text)]">
              {result.totalFeeCoin} {ticker}
            </p>
          </div>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1 text-[var(--text-muted)]">
              <span>Est. Net Rewards</span>
              <GlossaryTooltip term="apy" />
            </p>
            <p className="mt-1 break-words font-semibold tabular-nums text-[var(--success)]">
              {result.netCoin} {ticker}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[var(--text-muted)]">Est. USD Value</p>
            <p className="mt-1 break-words font-semibold tabular-nums text-[var(--success)]">
              {priceStatus === 'UNAVAILABLE' || Number(usdPrice) <= 0
                ? 'Price Unavailable'
                : `$${result.netUsd} USD`}
            </p>
            <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
              {priceStatus === 'LIVE' && priceSource
                ? `Live: ${priceSource}`
                : priceStatus === 'STALE'
                  ? 'Stale Price Warning'
                  : priceStatus === 'UNSYNCED'
                    ? 'Awaiting Market Sync'
                    : priceStatus === 'UNAVAILABLE'
                      ? 'No USD Feed'
                      : ''}
              {priceSyncedAt ? ` · ${new Date(priceSyncedAt).toLocaleTimeString()}` : ''}
            </p>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
