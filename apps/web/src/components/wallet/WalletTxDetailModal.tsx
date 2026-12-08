'use client';

import React from 'react';
import { ExternalLink, Layers, ShieldCheck } from 'lucide-react';
import type { WalletOnChainTxView } from '@staking/shared';
import { Badge } from '@/components/ui/Badge';
import { CopyableText } from '@/components/ui/CopyableText';
import { Modal } from '@/components/ui/Modal';

export interface WalletTxDetailData {
  transaction: WalletOnChainTxView & {
    fromExplorerUrl?: string | null;
    toExplorerUrl?: string | null;
  };
  relatedEvents: Array<{
    id: string;
    logKey: string;
    category: string;
    direction: string;
    txTypeLabel: string;
    assetSymbol: string | null;
    tokenStandard: string | null;
    tokenContractAddress: string | null;
    amountFormatted: string | null;
    fromAddress: string | null;
    toAddress: string | null;
  }>;
}

export function WalletTxDetailModal({
  detail,
  onClose,
}: {
  detail: WalletTxDetailData | null;
  onClose: () => void;
}) {
  if (!detail) return null;
  const tx = detail.transaction;

  return (
    <Modal
      open={Boolean(detail)}
      onClose={onClose}
      maxWidthClass="md:max-w-2xl"
      headerSlot={
        <div className="flex min-w-0 items-center gap-2.5">
          <Layers className="h-5 w-5 shrink-0 text-[var(--primary)]" />
          <div className="min-w-0">
            <h3 className="truncate text-base font-bold text-[var(--text)]">
              {tx.txTypeLabel} · {tx.networkName}
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              On-chain verified via {tx.providerUsed || tx.chainType}
            </p>
          </div>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              tone={
                tx.status === 'SUCCESS'
                  ? 'success'
                  : tx.status === 'FAILED'
                    ? 'danger'
                    : 'warning'
              }
            >
              {tx.status}
            </Badge>
            <Badge tone="muted">{tx.category.replace(/_/g, ' ')}</Badge>
            <Badge tone="primary">{tx.networkCode}</Badge>
          </div>
          {tx.explorerUrl ? (
            <a
              href={tx.explorerUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold text-[var(--primary)] hover:underline"
            >
              <span>View in {tx.networkName} Explorer</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
            <div className="text-[11px] text-[var(--text-muted)]">Transaction Hash</div>
            <div className="mt-1 break-all font-mono">
              <CopyableText value={tx.txHash} short={false} />
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
            <div className="text-[11px] text-[var(--text-muted)]">Timestamp & Block / Slot</div>
            <div className="mt-1 font-medium text-[var(--text)]">
              {tx.blockTimestamp ? new Date(tx.blockTimestamp).toLocaleString() : 'Timestamp unavailable'}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              Block / Slot: {tx.blockNumberOrSlot ?? '—'}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
            <div className="text-[11px] text-[var(--text-muted)]">Sender (From)</div>
            <div className="mt-1 flex items-center justify-between gap-2">
              {tx.fromAddress ? <CopyableText value={tx.fromAddress} /> : <span>—</span>}
              {tx.fromExplorerUrl ? (
                <a
                  href={tx.fromExplorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[var(--primary)] hover:underline"
                  title="Open sender in explorer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : null}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
            <div className="text-[11px] text-[var(--text-muted)]">Receiver / Contract (To)</div>
            <div className="mt-1 flex items-center justify-between gap-2">
              {tx.toAddress ? <CopyableText value={tx.toAddress} /> : <span>—</span>}
              {tx.toExplorerUrl ? (
                <a
                  href={tx.toExplorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[var(--primary)] hover:underline"
                  title="Open receiver in explorer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : null}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
            <div className="text-[11px] text-[var(--text-muted)]">Asset & Amount</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-[var(--text)]">
              {tx.amountFormatted ?? '—'} {tx.assetSymbol ?? ''}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {tx.assetName || 'Native / On-Chain Asset'}
              {tx.tokenStandard ? ` · ${tx.tokenStandard}` : ''}
            </div>
            {tx.tokenContractAddress ? (
              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <span>Contract:</span>
                <CopyableText value={tx.tokenContractAddress} />
              </div>
            ) : null}
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
            <div className="text-[11px] text-[var(--text-muted)]">Network Fee & Gas</div>
            <div className="mt-1 font-semibold tabular-nums text-[var(--text)]">
              {tx.feeFormatted ? `${tx.feeFormatted} ${tx.feeSymbol ?? ''}` : 'Fee unavailable from index'}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              Gas / Compute Units: {tx.gasUsed ?? '—'}
              {tx.gasPrice ? ` · Price: ${tx.gasPrice} Gwei` : ''}
            </div>
          </div>
        </div>

        {detail.relatedEvents.length > 1 ? (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Transfers & Sub-Events in This Transaction ({detail.relatedEvents.length})
            </div>
            <div className="space-y-2">
              {detail.relatedEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border)] px-2.5 py-2"
                >
                  <div>
                    <span className="font-semibold">{ev.txTypeLabel}</span>
                    {ev.tokenStandard ? (
                      <span className="ml-2 text-[10px] text-[var(--text-muted)]">{ev.tokenStandard}</span>
                    ) : null}
                  </div>
                  <div className="font-mono tabular-nums">
                    {ev.amountFormatted ?? '—'} {ev.assetSymbol ?? ''}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {tx.metadataJson ? (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
            <div className="mb-1 text-[11px] font-semibold text-[var(--text-muted)]">
              Protocol & Transaction Details
            </div>
            <pre className="max-h-40 overflow-auto rounded bg-[var(--panel)] p-2 font-mono text-[11px] text-[var(--text-muted)]">
              {JSON.stringify(tx.metadataJson, null, 2)}
            </pre>
          </div>
        ) : null}

        <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--success)]" />
          <span>Read-only blockchain telemetry retrieved directly from public RPC/indexer records.</span>
        </div>
      </div>
    </Modal>
  );
}
