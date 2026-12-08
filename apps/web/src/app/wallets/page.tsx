'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  ShieldCheck,
  Star,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useAccount, useChainId } from 'wagmi';
import type { ConnectedWalletProfile, WalletPortfolioSummaryView } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CopyableText } from '@/components/ui/CopyableText';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { useKeplrWallet, useSolanaWallet } from '@/components/wallet/Web3Providers';
import { WalletPortfolioPanel } from '@/components/wallet/WalletPortfolioPanel';
import { WalletTransactionHistory } from '@/components/wallet/WalletTransactionHistory';
import { apiFetch } from '@/lib/api';

interface AuthEventRow {
  id: string;
  chainType: 'EVM' | 'SOLANA' | 'COSMOS';
  address: string;
  walletProvider: string;
  eventType: string;
  ipAddress: string | null;
  createdAt: string;
}

export default function WalletsPage() {
  const { account, loadingAuth, openConnectWallet, refreshAccount, lastSocketTick } = useApp();
  const { address: liveEvmAddr, isConnected: isEvmConnected } = useAccount();
  const liveEvmChainId = useChainId();
  const solana = useSolanaWallet();
  const keplr = useKeplrWallet();

  const [wallets, setWallets] = useState<ConnectedWalletProfile[]>([]);
  const [history, setHistory] = useState<AuthEventRow[]>([]);
  const [selectedWalletId, setSelectedWalletId] = useState<string>('');
  const [portfolio, setPortfolio] = useState<WalletPortfolioSummaryView | null>(null);
  const [selectedNetwork, setSelectedNetwork] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [loadingPortfolio, setLoadingPortfolio] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const loadWallets = useCallback(() => {
    if (!account) {
      setWallets([]);
      setPortfolio(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    apiFetch<{ wallets: ConnectedWalletProfile[]; authHistory: AuthEventRow[] }>('/account/wallets')
      .then((res) => {
        const list = res.wallets ?? [];
        setWallets(list);
        setHistory(res.authHistory ?? []);
        setSelectedWalletId((prev) => {
          if (prev && list.some((w) => w.id === prev)) return prev;
          return list.find((w) => w.isPrimary)?.id ?? list[0]?.id ?? '';
        });
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [account]);

  useEffect(() => {
    loadWallets();
  }, [loadWallets, lastSocketTick]);

  // Reload portfolio on wallet switch or real-time WALLET_LIST_UPDATED socket tick without clearing existing view on socket ticks
  const prevWalletIdRef = React.useRef<string>('');
  useEffect(() => {
    if (!account || !selectedWalletId) {
      setPortfolio(null);
      prevWalletIdRef.current = '';
      return;
    }
    const walletSwitched = prevWalletIdRef.current !== selectedWalletId;
    prevWalletIdRef.current = selectedWalletId;
    if (walletSwitched) {
      setPortfolio(null);
      setSelectedNetwork('ALL');
      setLoadingPortfolio(true);
    }
    setErrMsg(null);
    apiFetch<WalletPortfolioSummaryView>(`/wallets/${selectedWalletId}`)
      .then((view) => setPortfolio(view))
      .catch((err) =>
        setErrMsg(err instanceof Error ? err.message : 'Unable to load blockchain portfolio.')
      )
      .finally(() => setLoadingPortfolio(false));
  }, [account, selectedWalletId, lastSocketTick]);

  const activeBrowserMismatch = useMemo(() => {
    if (!portfolio) return null;
    const w = portfolio.wallet;
    if (w.chainType === 'EVM' && isEvmConnected && liveEvmAddr) {
      if (liveEvmAddr.toLowerCase() !== w.address.toLowerCase()) {
        return {
          ecosystem: 'EVM' as const,
          activeAddress: liveEvmAddr,
          matchedStored: wallets.find(
            (x) => x.chainType === 'EVM' && x.address.toLowerCase() === liveEvmAddr.toLowerCase()
          ),
        };
      }
    }
    if (w.chainType === 'SOLANA' && solana.connectedAddress) {
      if (solana.connectedAddress !== w.checksumAddress) {
        return {
          ecosystem: 'SOLANA' as const,
          activeAddress: solana.connectedAddress,
          matchedStored: wallets.find(
            (x) => x.chainType === 'SOLANA' && x.checksumAddress === solana.connectedAddress
          ),
        };
      }
    }
    if (w.chainType === 'COSMOS' && keplr.connectedAddress) {
      if (keplr.connectedAddress !== w.checksumAddress) {
        return {
          ecosystem: 'COSMOS' as const,
          activeAddress: keplr.connectedAddress,
          matchedStored: wallets.find(
            (x) => x.chainType === 'COSMOS' && x.checksumAddress === keplr.connectedAddress
          ),
        };
      }
    }
    return null;
  }, [portfolio, isEvmConnected, liveEvmAddr, solana.connectedAddress, keplr.connectedAddress, wallets]);

  async function handleSyncWallet(networkCode?: string, loadMore = false) {
    if (!selectedWalletId) return;
    setSyncing(true);
    setErrMsg(null);
    try {
      const updated = await apiFetch<WalletPortfolioSummaryView>(`/wallets/${selectedWalletId}/sync`, {
        method: 'POST',
        body: JSON.stringify({
          ...(networkCode ? { networkCode } : {}),
          loadMore,
        }),
      });
      setPortfolio(updated);
      setMsg(loadMore ? 'Loaded older blockchain transaction page.' : 'Blockchain data synchronized.');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to synchronize blockchain data.');
    } finally {
      setSyncing(false);
    }
  }

  async function handleSetPrimary(walletId: string) {
    setErrMsg(null);
    setMsg(null);
    try {
      await apiFetch(`/account/wallets/${walletId}/primary`, { method: 'PATCH' });
      setMsg('Primary wallet updated.');
      await refreshAccount();
      loadWallets();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to switch primary wallet.');
    }
  }

  async function handleUnlink(walletId: string) {
    setErrMsg(null);
    setMsg(null);
    try {
      await apiFetch(`/account/wallets/${walletId}`, { method: 'DELETE' });
      setMsg('Wallet disconnected cleanly (your staking history & account remain intact).');
      if (walletId === selectedWalletId) {
        setPortfolio(null);
        setSelectedWalletId('');
      }
      await refreshAccount();
      loadWallets();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to disconnect wallet.');
    }
  }

  if (loadingAuth || loading) {
    return (
      <Card className="p-4">
        <TableSkeleton rows={5} />
      </Card>
    );
  }

  if (!account) {
    return (
      <Card className="mx-auto max-w-lg">
        <EmptyState
          title="Connect Your Crypto Wallet"
          description="Authenticate via SIWE (MetaMask, Trust Wallet, SafePal, WalletConnect), Solana signing (Phantom, Solflare), or Cosmos ADR-036 (Keplr) to view live blockchain balances and history."
          actionLabel="Connect Wallet"
          onAction={() => openConnectWallet('login')}
        />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Connected Wallets & On-Chain Explorer</h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Live multi-chain balances, token holdings, and historical transactions across your verified EVM, Solana, and Cosmos wallets.
          </p>
        </div>

        <Button variant="primary" size="sm" onClick={() => openConnectWallet('link')}>
          <Plus className="h-4 w-4" />
          <span>Link Another Wallet</span>
        </Button>
      </div>

      {msg ? (
        <div className="rounded-lg border border-[var(--success)]/40 bg-[var(--success)]/10 p-3 text-xs text-[var(--success)]">
          {msg}
        </div>
      ) : null}
      {errMsg ? (
        <div className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3 text-xs text-[var(--danger)]">
          {errMsg}
        </div>
      ) : null}

      {/* Browser Account Change Warning — Never mixes another account silently */}
      {activeBrowserMismatch ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--warning)]/50 bg-[var(--warning)]/10 p-3.5 text-xs">
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]" />
            <div className="min-w-0">
              <div className="font-semibold text-[var(--text)]">
                Active {activeBrowserMismatch.ecosystem} browser wallet switched to{' '}
                <code className="font-mono">{activeBrowserMismatch.activeAddress}</code>
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                {activeBrowserMismatch.matchedStored
                  ? 'This address is already verified on your account. Switch the viewer to see its live balances & history.'
                  : 'Link and verify this newly selected address to inspect its blockchain portfolio.'}
              </p>
            </div>
          </div>
          {activeBrowserMismatch.matchedStored ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setSelectedWalletId(activeBrowserMismatch.matchedStored!.id)}
            >
              Switch Viewer to Active Wallet
            </Button>
          ) : (
            <Button variant="primary" size="sm" onClick={() => openConnectWallet('link')}>
              Verify & Link Active Account
            </Button>
          )}
        </div>
      ) : null}

      {/* Verified Wallets Selector & Management Card */}
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-[var(--primary)]" />
            <h2 className="text-sm font-semibold">Verified Addresses ({wallets.length})</h2>
          </div>
          {isEvmConnected && liveEvmAddr ? (
            <span className="text-[11px] text-[var(--text-muted)]">
              Browser EVM Chain ID: <strong className="text-[var(--text)]">{liveEvmChainId}</strong>
            </span>
          ) : null}
        </div>

        {wallets.length === 0 ? (
          <EmptyState
            title="No Web3 wallets linked yet"
            description="Link MetaMask, Trust Wallet, SafePal, WalletConnect, Phantom, Solflare, or Keplr without affecting your existing account."
            actionLabel="Connect & Link Wallet"
            onAction={() => openConnectWallet('link')}
          />
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {wallets.map((w) => {
              const isSelected = w.id === selectedWalletId;
              return (
                <div
                  key={w.id}
                  onClick={() => setSelectedWalletId(w.id)}
                  className={`flex cursor-pointer flex-col justify-between gap-3 rounded-lg px-2 py-3 transition sm:flex-row sm:items-center ${
                    isSelected ? 'bg-[var(--primary)]/5' : 'hover:bg-[var(--panel-hover)]/40'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={isSelected ? 'primary' : 'muted'}>{w.chainType}</Badge>
                      <CopyableText value={w.checksumAddress} />
                      {w.isPrimary ? (
                        <Badge tone="success">
                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                          Primary
                        </Badge>
                      ) : null}
                      {isSelected ? <Badge tone="primary">Viewing</Badge> : null}
                    </div>
                    <p className="break-words text-[11px] text-[var(--text-muted)]">
                      Provider: {w.walletProvider} · Verified {new Date(w.verifiedAt).toLocaleDateString()}
                    </p>
                  </div>

                  <div
                    className="flex shrink-0 flex-wrap items-center gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Button
                      variant={isSelected ? 'primary' : 'secondary'}
                      size="sm"
                      onClick={() => setSelectedWalletId(w.id)}
                    >
                      {isSelected ? 'Selected' : 'Inspect'}
                    </Button>
                    {!w.isPrimary ? (
                      <Button variant="secondary" size="sm" onClick={() => void handleSetPrimary(w.id)}>
                        <Star className="h-3.5 w-3.5" />
                        <span>Set Primary</span>
                      </Button>
                    ) : null}
                    {wallets.length > 1 ? (
                      <Button variant="danger" size="sm" onClick={() => void handleUnlink(w.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Disconnect</span>
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Live Multi-Chain Portfolio & On-Chain History */}
      {selectedWalletId ? (
        loadingPortfolio ? (
          <Card className="p-4">
            <TableSkeleton rows={6} />
          </Card>
        ) : (
          <div className="space-y-6">
            <WalletPortfolioPanel
              portfolio={portfolio}
              syncing={syncing}
              selectedNetwork={selectedNetwork}
              onSelectNetwork={setSelectedNetwork}
              onSyncNow={(netCode) => void handleSyncWallet(netCode, false)}
            />

            <WalletTransactionHistory
              walletId={selectedWalletId}
              portfolio={portfolio}
              selectedNetwork={selectedNetwork}
              onSyncMore={(netCode) => void handleSyncWallet(netCode, true)}
              syncing={syncing}
            />
          </div>
        )
      ) : null}

      <Card className="p-4">
        <div className="mb-3 flex items-center gap-2 border-b border-[var(--border)] pb-2.5">
          <ShieldCheck className="h-4 w-4 text-[var(--success)]" />
          <h2 className="text-sm font-semibold">Recent Wallet Authentication History</h2>
        </div>
        {history.length === 0 ? (
          <p className="py-4 text-xs text-[var(--text-muted)]">No wallet authentication events yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-normal">Date</th>
                  <th className="px-2 py-2 font-normal">Action</th>
                  <th className="px-2 py-2 font-normal">Ecosystem</th>
                  <th className="px-2 py-2 font-normal">Wallet</th>
                  <th className="py-2 pl-2 font-normal">Provider</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {history.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2 pr-3 text-[var(--text-muted)]">
                      {new Date(ev.createdAt).toLocaleString()}
                    </td>
                    <td className="px-2 py-2 font-medium">{ev.eventType}</td>
                    <td className="px-2 py-2">{ev.chainType}</td>
                    <td className="px-2 py-2">
                      <CopyableText value={ev.address} />
                    </td>
                    <td className="py-2 pl-2 text-[var(--text-muted)]">{ev.walletProvider}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
