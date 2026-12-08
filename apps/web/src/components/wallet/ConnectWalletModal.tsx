'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, ShieldCheck, Wallet } from 'lucide-react';
import {
  useAccount,
  useChainId,
  useConnect,
  useConnectors,
  useDisconnect,
  useSignMessage,
} from 'wagmi';
import { useApp } from '@/components/Providers';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useKeplrWallet, useSolanaWallet } from '@/components/wallet/Web3Providers';
import { getWalletsByEcosystem } from '@/components/wallet/wallet-registry';
import { apiFetch } from '@/lib/api';

interface ConnectWalletModalProps {
  open: boolean;
  mode?: 'login' | 'link';
  onClose: () => void;
  onSuccess?: () => void;
}

const KNOWN_EVM_WALLETS = [
  {
    id: 'metamask',
    name: 'MetaMask',
    match: ['metamask'],
    installUrl: 'https://metamask.io/download/',
  },
  {
    id: 'trustwallet',
    name: 'Trust Wallet',
    match: ['trust'],
    installUrl: 'https://trustwallet.com/browser-extension',
  },
  {
    id: 'okx',
    name: 'OKX Wallet',
    match: ['okx'],
    installUrl: 'https://www.okx.com/web3',
  },
  {
    id: 'rabby',
    name: 'Rabby Wallet',
    match: ['rabby'],
    installUrl: 'https://rabby.io/',
  },
  {
    id: 'coinbase',
    name: 'Coinbase Wallet',
    match: ['coinbase'],
    installUrl: 'https://www.coinbase.com/wallet/downloads',
  },
  {
    id: 'safepal',
    name: 'SafePal',
    match: ['safepal'],
    installUrl: 'https://www.safepal.com/extension',
  },
] as const;

const KNOWN_COSMOS_CHAINS = [
  { id: 'cosmoshub-4', label: 'Cosmos Hub (ATOM)' },
  { id: 'osmosis-1', label: 'Osmosis (OSMO)' },
  { id: 'celestia', label: 'Celestia (TIA)' },
  { id: 'injective-1', label: 'Injective (INJ)' },
  { id: 'stride-1', label: 'Stride (STRD)' },
  { id: 'neutron-1', label: 'Neutron (NTRN)' },
] as const;

function formatWalletError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('ProviderNotFoundError') || msg.includes('Provider not found')) {
    return 'No EVM browser wallet extension was detected in this browser. Install MetaMask, Trust Wallet, or SafePal (or allow the extension on localhost), then refresh and try again.';
  }
  if (msg.includes('Request rejected') || msg.toLowerCase().includes('user rejected')) {
    return 'Connection or signature request was cancelled in your wallet.';
  }
  if (msg.includes('Keplr wallet extension was not detected')) {
    return msg;
  }
  return msg.replace(/Version:\s*@wagmi\/core@[^\s]+/gi, '').trim();
}

export function ConnectWalletModal({
  open,
  mode = 'login',
  onClose,
  onSuccess,
}: ConnectWalletModalProps) {
  const { account, refreshAccount } = useApp();
  const [ecosystem, setEcosystem] = useState<'EVM' | 'SOLANA' | 'COSMOS' | 'OTHER'>('EVM');
  const [cosmosChainId, setCosmosChainId] = useState<string>('cosmoshub-4');
  const [readonlyEcosystem, setReadonlyEcosystem] = useState<'BITCOIN' | 'CARDANO' | 'POLKADOT'>('BITCOIN');
  const [readonlyAddress, setReadonlyAddress] = useState('');
  const [readonlyLabel, setReadonlyLabel] = useState('');
  const [step, setStep] = useState<'select' | 'signing' | 'done'>('select');
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasWindowEthereum, setHasWindowEthereum] = useState(false);

  // Wagmi EVM hooks
  const { address: evmAddress, isConnected: isEvmConnected, connector: activeConnector } = useAccount();
  const chainId = useChainId();
  const { connectAsync } = useConnect();
  const connectors = useConnectors();
  const { disconnectAsync } = useDisconnect();
  const { signMessageAsync } = useSignMessage();

  // Solana & Cosmos hooks
  const solana = useSolanaWallet();
  const keplr = useKeplrWallet();
  const keplrDescriptor = useMemo(() => getWalletsByEcosystem('COSMOS')[0], []);

  const refreshKeplrDetection = keplr.refreshDetection;
  useEffect(() => {
    if (open) {
      refreshKeplrDetection();
    }
  }, [open, refreshKeplrDetection]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const w = window as unknown as {
      ethereum?: unknown;
      trustwallet?: unknown;
      safepalProvider?: unknown;
    };
    setHasWindowEthereum(Boolean(w.ethereum || w.trustwallet || w.safepalProvider));
  }, [open]);

  const discoveredEvmConnectors = useMemo(() => {
    return connectors.filter((c) => {
      if (c.id === 'walletConnect') return true;
      if (c.id === 'injected') return hasWindowEthereum;
      // EIP-6963 announced wallets have rdns / name other than generic 'injected'
      return true;
    });
  }, [connectors, hasWindowEthereum]);

  const walletConnectConnector = useMemo(
    () => connectors.find((c) => c.id === 'walletConnect'),
    [connectors],
  );

  async function authenticateEvm(
    targetConnector: (typeof connectors)[number],
    label: string,
  ) {
    setError(null);
    setBusyProvider(label);
    try {
      let addr = evmAddress;
      let activeChainId = chainId;

      if (!isEvmConnected || activeConnector?.uid !== targetConnector.uid) {
        if (isEvmConnected) await disconnectAsync().catch(() => undefined);
        const res = await connectAsync({ connector: targetConnector });
        addr = res.accounts[0];
        activeChainId = res.chainId;
      }

      if (!addr) throw new Error('No EVM account returned by wallet.');

      setStep('signing');
      const challenge = await apiFetch<{ nonce: string; message: string }>('/auth/wallet/nonce', {
        method: 'POST',
        body: JSON.stringify({
          address: addr,
          chainType: 'EVM',
          chainId: activeChainId,
        }),
      });

      const signature = await signMessageAsync({ message: challenge.message });

      if (mode === 'link') {
        await apiFetch('/account/wallets/link', {
          method: 'POST',
          body: JSON.stringify({
            address: addr,
            chainType: 'EVM',
            message: challenge.message,
            signature,
            walletProvider: label.toLowerCase().replace(/\s+/g, '_'),
          }),
        });
      } else {
        await apiFetch('/auth/wallet/verify', {
          method: 'POST',
          body: JSON.stringify({
            address: addr,
            chainType: 'EVM',
            message: challenge.message,
            signature,
            walletProvider: label.toLowerCase().replace(/\s+/g, '_'),
          }),
        });
      }

      setStep('done');
      await refreshAccount();
      onSuccess?.();
      setTimeout(() => {
        setStep('select');
        onClose();
      }, 600);
    } catch (err) {
      setStep('select');
      setError(formatWalletError(err));
    } finally {
      setBusyProvider(null);
    }
  }

  async function authenticateSolana(walletId: string) {
    setError(null);
    setBusyProvider(walletId);
    try {
      const { address, providerId } = await solana.connect(walletId);
      setStep('signing');

      const challenge = await apiFetch<{ nonce: string; message: string }>('/auth/wallet/nonce', {
        method: 'POST',
        body: JSON.stringify({
          address,
          chainType: 'SOLANA',
        }),
      });

      const signature = await solana.signMessage(challenge.message);

      if (mode === 'link') {
        await apiFetch('/account/wallets/link', {
          method: 'POST',
          body: JSON.stringify({
            address,
            chainType: 'SOLANA',
            message: challenge.message,
            signature,
            walletProvider: providerId,
          }),
        });
      } else {
        await apiFetch('/auth/wallet/verify', {
          method: 'POST',
          body: JSON.stringify({
            address,
            chainType: 'SOLANA',
            message: challenge.message,
            signature,
            walletProvider: providerId,
          }),
        });
      }

      setStep('done');
      await refreshAccount();
      onSuccess?.();
      setTimeout(() => {
        setStep('select');
        onClose();
      }, 600);
    } catch (err) {
      setStep('select');
      setError(formatWalletError(err));
    } finally {
      setBusyProvider(null);
    }
  }

  async function authenticateCosmos(
    providerId: 'keplr' | 'leap',
    targetChainId = 'cosmoshub-4'
  ) {
    setError(null);
    setBusyProvider(providerId);
    try {
      const { address, publicKeyBase64 } = await keplr.connect(targetChainId, providerId);
      setStep('signing');

      const challenge = await apiFetch<{ nonce: string; message: string }>('/auth/wallet/nonce', {
        method: 'POST',
        body: JSON.stringify({
          address,
          chainType: 'COSMOS',
        }),
      });

      const signed = await keplr.signArbitraryMessage(
        challenge.message,
        targetChainId,
        address,
        providerId,
      );

      const payload = {
        address,
        chainType: 'COSMOS',
        message: challenge.message,
        signature: signed.signature,
        publicKey: signed.pubKey || publicKeyBase64,
        walletProvider: providerId,
      };

      if (mode === 'link') {
        await apiFetch('/account/wallets/link', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/auth/wallet/verify', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }

      setStep('done');
      await refreshAccount();
      onSuccess?.();
      setTimeout(() => {
        setStep('select');
        onClose();
      }, 600);
    } catch (err) {
      setStep('select');
      setError(formatWalletError(err));
    } finally {
      setBusyProvider(null);
    }
  }

  async function linkReadonlyAddress(e: React.FormEvent) {
    e.preventDefault();
    if (!account) {
      setError('Sign in first using EVM, Solana, or Cosmos before linking a read-only address.');
      return;
    }
    setError(null);
    setBusyProvider(readonlyEcosystem);
    try {
      await apiFetch('/account/wallets/link-readonly', {
        method: 'POST',
        body: JSON.stringify({
          chainType: readonlyEcosystem,
          address: readonlyAddress.trim(),
          walletProvider: `${readonlyEcosystem.toLowerCase()}_readonly`,
          label: readonlyLabel.trim() || undefined,
        }),
      });
      setReadonlyAddress('');
      setReadonlyLabel('');
      setStep('done');
      await refreshAccount();
      onSuccess?.();
      setTimeout(() => {
        setStep('select');
        onClose();
      }, 600);
    } catch (err) {
      setStep('select');
      setError(formatWalletError(err));
    } finally {
      setBusyProvider(null);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        setStep('select');
        setError(null);
        onClose();
      }}
      maxWidthClass="md:max-w-md"
      headerSlot={
        <div className="flex min-w-0 items-center gap-2.5">
          <Wallet className="h-5 w-5 shrink-0 text-[var(--primary)]" />
          <div className="min-w-0">
            <h2 className="break-words text-base font-bold text-[var(--text)]">
              {mode === 'link' ? 'Link Additional Wallet' : 'Connect & Sign In with Wallet'}
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Cryptographic proof of ownership · No gas fee · Non-custodial
            </p>
          </div>
        </div>
      }
    >
      {step === 'done' ? (
        <div className="py-6 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-[var(--success)]" />
          <h3 className="mt-3 text-base font-semibold">Wallet Verified</h3>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Authenticated session established securely.
          </p>
        </div>
      ) : step === 'signing' ? (
        <div className="py-6 text-center">
          <KeyRound className="mx-auto h-9 w-9 animate-pulse text-[var(--primary)]" />
          <h3 className="mt-3 text-sm font-semibold">Sign Authentication Message</h3>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Confirm the read-only signature request inside your wallet prompt. No funds move.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Ecosystem Tabs */}
          <div className="grid grid-cols-4 gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1">
            <button
              type="button"
              onClick={() => {
                setEcosystem('EVM');
                setError(null);
              }}
              className={`rounded-md px-2 py-2 text-xs font-semibold transition ${
                ecosystem === 'EVM'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              EVM
            </button>
            <button
              type="button"
              onClick={() => {
                setEcosystem('SOLANA');
                setError(null);
              }}
              className={`rounded-md px-2 py-2 text-xs font-semibold transition ${
                ecosystem === 'SOLANA'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Solana
            </button>
            <button
              type="button"
              onClick={() => {
                setEcosystem('COSMOS');
                setError(null);
              }}
              className={`rounded-md px-2 py-2 text-xs font-semibold transition ${
                ecosystem === 'COSMOS'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Cosmos
            </button>
            <button
              type="button"
              onClick={() => {
                setEcosystem('OTHER');
                setError(null);
              }}
              className={`rounded-md px-2 py-2 text-xs font-semibold transition ${
                ecosystem === 'OTHER'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              BTC/ADA
            </button>
          </div>

          {ecosystem === 'EVM' ? (
            <div className="space-y-2">
              {/* Detected EVM browser wallets via EIP-6963 / injected */}
              {discoveredEvmConnectors
                .filter((c) => c.id !== 'walletConnect')
                .map((c) => (
                  <button
                    key={c.uid}
                    type="button"
                    disabled={Boolean(busyProvider)}
                    onClick={() => void authenticateEvm(c, c.name)}
                    className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3 text-left text-sm font-medium transition hover:border-[var(--primary)] hover:bg-[var(--panel-hover)] disabled:opacity-50 sm:px-4"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[var(--text)]">
                        {c.name === 'Injected' ? 'Browser Wallet Extension' : c.name}
                      </div>
                      <div className="text-[11px] text-[var(--success)]">
                        Detected · EIP-4361 SIWE
                      </div>
                    </div>
                    <span className="shrink-0 whitespace-nowrap rounded bg-[var(--primary)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary-text)]">
                      {busyProvider === c.name ? 'Connecting...' : 'Connect'}
                    </span>
                  </button>
                ))}

              {/* Install cards for major EVM wallets that aren't detected in browser yet */}
              {KNOWN_EVM_WALLETS.filter(
                (kw) =>
                  !discoveredEvmConnectors.some((c) =>
                    kw.match.some((m) => c.name.toLowerCase().includes(m)),
                  ),
              ).map((kw) => (
                <div
                  key={kw.id}
                  className="flex min-h-[48px] items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 sm:px-4"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[var(--text)]">{kw.name}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Extension not detected in this browser
                    </div>
                  </div>
                  <a
                    href={kw.installUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded bg-[var(--chip)] px-2.5 py-1 text-xs font-medium text-[var(--primary)] hover:underline"
                  >
                    <span>Install</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              ))}

              {/* WalletConnect Mobile QR Row */}
              {walletConnectConnector ? (
                <button
                  type="button"
                  disabled={Boolean(busyProvider)}
                  onClick={() => void authenticateEvm(walletConnectConnector, 'WalletConnect')}
                  className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3 text-left text-sm font-medium transition hover:border-[var(--primary)] hover:bg-[var(--panel-hover)] disabled:opacity-50 sm:px-4"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--text)]">WalletConnect</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Scan QR with MetaMask Mobile, Trust Wallet, or SafePal
                    </div>
                  </div>
                  <span className="shrink-0 whitespace-nowrap rounded bg-[var(--primary)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary-text)]">
                    {busyProvider === 'WalletConnect' ? 'Opening...' : 'Scan QR'}
                  </span>
                </button>
              ) : (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-[11px] text-[var(--text-muted)] sm:px-4">
                  <strong className="text-[var(--text)]">WalletConnect Mobile QR:</strong> Set{' '}
                  <code className="break-all">NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID</code> in <code>.env</code> to enable QR scanning for mobile wallets.
                </div>
              )}
            </div>
          ) : ecosystem === 'SOLANA' ? (
            <div className="space-y-2">
              {solana.availableWallets.map((w) => (
                <div
                  key={w.id}
                  className="flex min-h-[48px] items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3 sm:px-4"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">{w.name}</div>
                    <div
                      className={`text-[11px] ${
                        w.detected ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {w.detected ? 'Detected in browser' : 'Extension not detected'}
                    </div>
                  </div>
                  {w.detected ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={Boolean(busyProvider)}
                      onClick={() => void authenticateSolana(w.id)}
                      className="shrink-0 whitespace-nowrap"
                    >
                      {busyProvider === w.id ? 'Connecting...' : 'Connect'}
                    </Button>
                  ) : (
                    <a
                      href={w.installUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded bg-[var(--chip)] px-2.5 py-1 text-xs text-[var(--primary)] hover:underline"
                    >
                      <span>Install</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          ) : ecosystem === 'COSMOS' ? (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="keplr-chain-select"
                  className="mb-1 block text-[11px] font-medium text-[var(--text-muted)]"
                >
                  Cosmos Network (Keplr / Leap)
                </label>
                <select
                  id="keplr-chain-select"
                  value={cosmosChainId}
                  onChange={(e) => setCosmosChainId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                >
                  {KNOWN_COSMOS_CHAINS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} · {c.id}
                    </option>
                  ))}
                </select>
              </div>
              {[
                {
                  id: 'keplr' as const,
                  name: 'Keplr Wallet',
                  detected: keplr.detectedProviders.keplr,
                  installUrl: keplrDescriptor?.installUrl || 'https://www.keplr.app/get',
                },
                {
                  id: 'leap' as const,
                  name: 'Leap Cosmos Wallet',
                  detected: keplr.detectedProviders.leap,
                  installUrl: 'https://www.leapwallet.io/download',
                },
              ].map((cp) => (
                <div
                  key={cp.id}
                  className="flex min-h-[52px] items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3 sm:px-4"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[var(--text)]">
                      {cp.name} ({KNOWN_COSMOS_CHAINS.find((c) => c.id === cosmosChainId)?.label ?? cosmosChainId})
                    </div>
                    <div
                      className={`text-[11px] ${
                        cp.detected ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {cp.detected
                        ? 'Detected · Cosmos ADR-036 Secp256k1'
                        : 'Extension not detected in this browser'}
                    </div>
                  </div>
                  {cp.detected ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={Boolean(busyProvider)}
                      onClick={() => void authenticateCosmos(cp.id, cosmosChainId)}
                      className="shrink-0 whitespace-nowrap"
                    >
                      {busyProvider === cp.id ? 'Connecting...' : 'Connect'}
                    </Button>
                  ) : (
                    <a
                      href={cp.installUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded bg-[var(--chip)] px-2.5 py-1 text-xs font-medium text-[var(--primary)] hover:underline"
                    >
                      <span>Install</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              ))}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-[11px] text-[var(--text-muted)] sm:px-4">
                Supports <strong className="text-[var(--text)]">Cosmos Hub, Osmosis, Celestia, Injective, Stride, Neutron, and custom Cosmos chains</strong> IBC balances & historical transactions.
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void linkReadonlyAddress(e)} className="space-y-3">
              {!account ? (
                <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-3 text-xs text-[var(--text)]">
                  Sign in first with EVM, Solana, or Cosmos, then link read-only Bitcoin, Cardano, or Polkadot addresses to track their live balances alongside your portfolio.
                </div>
              ) : (
                <>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--text-muted)]">
                      Ecosystem (Read-Only Portfolio Sync)
                    </label>
                    <select
                      value={readonlyEcosystem}
                      onChange={(e) => setReadonlyEcosystem(e.target.value as 'BITCOIN' | 'CARDANO' | 'POLKADOT')}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                    >
                      <option value="BITCOIN">Bitcoin (UTXO via Mempool.space)</option>
                      <option value="CARDANO">Cardano (ADA + Native Tokens via Koios)</option>
                      <option value="POLKADOT">Polkadot (DOT via Subscan)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--text-muted)]">
                      Public Wallet Address
                    </label>
                    <input
                      type="text"
                      required
                      value={readonlyAddress}
                      onChange={(e) => setReadonlyAddress(e.target.value)}
                      placeholder={
                        readonlyEcosystem === 'BITCOIN'
                          ? 'bc1q... / 1... / 3...'
                          : readonlyEcosystem === 'CARDANO'
                            ? 'addr1...'
                            : '1... (Polkadot SS58)'
                      }
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--text-muted)]">
                      Optional Label
                    </label>
                    <input
                      type="text"
                      value={readonlyLabel}
                      onChange={(e) => setReadonlyLabel(e.target.value)}
                      placeholder="e.g. Hardware Vault"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                    />
                  </div>
                  <Button type="submit" variant="primary" size="sm" disabled={Boolean(busyProvider)} className="w-full">
                    {busyProvider ? 'Linking & Syncing...' : 'Link Read-Only Wallet Address'}
                  </Button>
                </>
              )}
            </form>
          )}

          {error ? (
            <div className="break-words rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3 text-xs text-[var(--danger)]">
              {error}
            </div>
          ) : null}

          <div className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-[11px] text-[var(--text-muted)]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" />
            <span>
              We never request or store seed phrases or private keys. Authentication proves ownership via cryptographic signature only.
            </span>
          </div>
        </div>
      )}
    </Modal>
  );
}
