'use client';

import React from 'react';
import Link from 'next/link';
import { ExternalLink, Layers, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { WalletAssetBalanceView } from '@staking/shared';
import { Badge } from '@/components/ui/Badge';
import { CopyableText } from '@/components/ui/CopyableText';
import { Modal } from '@/components/ui/Modal';
import { formatAssetAmount, formatOptionalUsd, isNativeAssetHolding } from '@/lib/wallet-assets';

export function WalletAssetDetailModal({
  asset,
  onClose,
}: {
  asset: WalletAssetBalanceView | null;
  onClose: () => void;
}) {
  if (!asset) return null;

  const isNative = isNativeAssetHolding(asset);
  const changeNum = asset.change24hPct !== null && asset.change24hPct !== undefined
    ? Number(asset.change24hPct)
    : null;

  return (
    <Modal
      open={Boolean(asset)}
      onClose={onClose}
      maxWidthClass="md:max-w-lg"
      headerSlot={
        <div className="flex min-w-0 items-center gap-3">
          {asset.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={asset.logoUrl} alt={asset.symbol} className="h-9 w-9 shrink-0 rounded-full" />
          ) : (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--chip)] text-xs font-bold text-[var(--primary)]">
              {asset.symbol.slice(0, 3)}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-bold text-[var(--text)]">
                {asset.name} ({asset.symbol})
              </h2>
              {asset.isTestnet ? <Badge tone="warning">Testnet</Badge> : null}
              <Badge tone={asset.verificationStatus === 'VERIFIED' ? 'success' : 'muted'}>
                {asset.verificationStatus || 'DETECTED'}
              </Badge>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              {asset.networkName} · {asset.standard}
            </p>
          </div>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        {/* Highlighted Balance & Valuation */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5">
            <div className="text-[11px] text-[var(--text-muted)]">On-Chain Balance</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[var(--text)]">
              {formatAssetAmount(asset.balanceFormatted, 8)} {asset.symbol}
            </div>
            <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
              Decimals: {asset.decimals} · {isNative ? 'Native Gas Asset' : 'Token Asset'}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5">
            <div className="text-[11px] text-[var(--text-muted)]">Live USD Valuation</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-[var(--text)]">
              {formatOptionalUsd(asset.usdValue)}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-[var(--text-muted)]">
              <span>Unit: {formatOptionalUsd(asset.usdPrice, 2, 6)}</span>
              {changeNum !== null && Number.isFinite(changeNum) ? (
                <span className={changeNum >= 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'}>
                  {changeNum >= 0 ? '+' : ''}
                  {changeNum.toFixed(2)}% (24h)
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {/* Metadata Rows */}
        <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5">
          <div className="flex items-center justify-between gap-3 py-2.5">
            <span className="text-[var(--text-muted)]">Network</span>
            <span className="font-medium text-[var(--text)]">
              {asset.networkName} {asset.chainId ? `(Chain ID ${asset.chainId})` : ''}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 py-2.5">
            <span className="text-[var(--text-muted)]">Token Standard</span>
            <Badge tone={isNative ? 'primary' : 'muted'}>{asset.standard}</Badge>
          </div>
          <div className="flex items-center justify-between gap-3 py-2.5">
            <span className="text-[var(--text-muted)]">Contract / Mint / Denom</span>
            {asset.contractAddress ? (
              <CopyableText value={asset.contractAddress} />
            ) : (
              <span className="text-[var(--text-muted)]">Native Coin (No Contract)</span>
            )}
          </div>
          {asset.accountAddress ? (
            <div className="flex items-center justify-between gap-3 py-2.5">
              <span className="text-[var(--text-muted)]">Holding Wallet</span>
              <div className="flex items-center gap-2">
                {asset.walletProvider ? (
                  <span className="text-[11px] text-[var(--text-muted)]">{asset.walletProvider}</span>
                ) : null}
                <CopyableText value={asset.accountAddress} />
              </div>
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-3 py-2.5">
            <span className="text-[var(--text-muted)]">Discovery Source</span>
            <span className="font-mono text-[11px] text-[var(--text)]">
              {asset.discoverySource || 'onchain-rpc'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 py-2.5">
            <span className="text-[var(--text-muted)]">Price Feed Source</span>
            <span className="font-mono text-[11px] text-[var(--text)]">
              {asset.priceSource || (asset.isTestnet ? 'Excluded (Testnet)' : 'Unavailable')}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 py-2.5">
            <span className="text-[var(--text-muted)]">Last Synced</span>
            <span className="text-[var(--text)]">
              {new Date(asset.updatedAt).toLocaleString()}
            </span>
          </div>
        </div>

        {/* Truthful Verification Note */}
        <div className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-[11px] text-[var(--text-muted)]">
          {asset.usdValue !== null ? (
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" />
          ) : (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]" />
          )}
          <span>
            {asset.isTestnet
              ? 'Testnet balances carry real on-chain quantities but intentionally report USD value as Unavailable so testnet tokens are never priced like mainnet assets.'
              : asset.usdValue !== null
                ? 'Valuation matched against verified contract/native market feeds. No simulated pricing used.'
                : 'No verified DEX/CEX USD market pair matched this exact contract on this network. Real on-chain token balance is preserved.'}
          </span>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {asset.explorerUrl ? (
            <a
              href={asset.explorerUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs font-medium text-[var(--text)] hover:border-[var(--primary)] hover:text-[var(--primary)]"
            >
              <span>View on Explorer</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : null}
          {asset.stakingAssetId ? (
            <Link
              href={`/explore/${asset.stakingAssetId}`}
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-text)] hover:opacity-90"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Stake {asset.symbol}</span>
            </Link>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
