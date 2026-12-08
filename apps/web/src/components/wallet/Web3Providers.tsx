'use client';

import { KeplrProvider } from './KeplrProvider';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getWallets } from '@wallet-standard/app';
import bs58 from 'bs58';
import { createConfig, http, WagmiProvider } from 'wagmi';
import { arbitrum, avalanche, base, bsc, mainnet, optimism, polygon, sepolia } from 'wagmi/chains';
import { coinbaseWallet, injected, walletConnect } from 'wagmi/connectors';

const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || '';

const connectors = WALLETCONNECT_PROJECT_ID
  ? [
      injected(),
      coinbaseWallet({ appName: 'MyloraStake' }),
      walletConnect({
        projectId: WALLETCONNECT_PROJECT_ID,
        metadata: {
          name: 'MyloraStake',
          description: 'Non-custodial multi-chain cryptocurrency staking platform',
          url: typeof window !== 'undefined' ? window.location.origin : 'https://mylorastake.com',
          icons: [],
        },
      }),
    ]
  : [injected(), coinbaseWallet({ appName: 'MyloraStake' })];

export const wagmiConfig = createConfig({
  chains: [mainnet, sepolia, bsc, polygon, arbitrum, optimism, avalanche, base],
  multiInjectedProviderDiscovery: true,
  connectors,
  ssr: true,
  transports: {
    [mainnet.id]: http(),
    [sepolia.id]: http(),
    [bsc.id]: http(),
    [polygon.id]: http(),
    [arbitrum.id]: http(),
    [optimism.id]: http(),
    [avalanche.id]: http(),
    [base.id]: http(),
  },
});

export interface SolanaInjectedProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toBase58(): string; toString(): string } | null;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{ publicKey: { toBase58(): string } }>;
  disconnect: () => Promise<void>;
  signMessage: (message: Uint8Array, display?: string) => Promise<{ signature: Uint8Array } | Uint8Array>;
  on?: (event: 'accountChanged' | 'disconnect' | 'connect', cb: (...args: unknown[]) => void) => void;
  off?: (event: 'accountChanged' | 'disconnect' | 'connect', cb: (...args: unknown[]) => void) => void;
  removeListener?: (event: 'accountChanged' | 'disconnect' | 'connect', cb: (...args: unknown[]) => void) => void;
}

interface SolanaWalletOption {
  id: string;
  name: string;
  detected: boolean;
  installUrl: string;
}

interface SolanaWalletContextValue {
  availableWallets: SolanaWalletOption[];
  connectedAddress: string | null;
  providerId: string | null;
  connect: (preferred?: string) => Promise<{ address: string; providerId: string }>;
  disconnect: () => Promise<void>;
  signMessage: (message: string) => Promise<string>;
}

const SolanaWalletContext = createContext<SolanaWalletContextValue | null>(null);

function getInjectedSolanaProvider(preferred?: string): {
  provider: SolanaInjectedProvider | null;
  id: string;
} {
  if (typeof window === 'undefined') return { provider: null, id: 'phantom' };
  const w = window as unknown as {
    phantom?: { solana?: SolanaInjectedProvider };
    solflare?: SolanaInjectedProvider;
    okxwallet?: { solana?: SolanaInjectedProvider };
    backpack?: { solana?: SolanaInjectedProvider };
    solana?: SolanaInjectedProvider;
  };
  const norm = preferred?.toLowerCase();
  if (norm === 'solflare' && w.solflare) return { provider: w.solflare, id: 'solflare' };
  if (norm === 'okx' && w.okxwallet?.solana) return { provider: w.okxwallet.solana, id: 'okx' };
  if (norm === 'backpack' && w.backpack?.solana) return { provider: w.backpack.solana, id: 'backpack' };
  if (norm === 'phantom' && (w.phantom?.solana || w.solana?.isPhantom)) {
    return { provider: w.phantom?.solana ?? w.solana!, id: 'phantom' };
  }
  if (w.phantom?.solana) return { provider: w.phantom.solana, id: 'phantom' };
  if (w.solana?.isPhantom) return { provider: w.solana, id: 'phantom' };
  if (w.solflare) return { provider: w.solflare, id: 'solflare' };
  if (w.okxwallet?.solana) return { provider: w.okxwallet.solana, id: 'okx' };
  if (w.backpack?.solana) return { provider: w.backpack.solana, id: 'backpack' };
  return { provider: w.solana ?? null, id: 'phantom' };
}

function discoverWalletStandardSolana() {
  try {
    return getWallets()
      .get()
      .filter((wallet) => Boolean((wallet.features as Record<string, unknown>)['solana:signMessage']));
  } catch {
    return [];
  }
}

function SolanaProvider({ children }: { children: React.ReactNode }) {
  const [connectedAddress, setConnectedAddress] = useState<string | null>(null);
  const [providerId, setProviderId] = useState<string | null>(null);
  const [availableWallets, setAvailableWallets] = useState<SolanaWalletOption[]>([
    { id: 'phantom', name: 'Phantom', detected: false, installUrl: 'https://phantom.app/' },
    { id: 'solflare', name: 'Solflare', detected: false, installUrl: 'https://solflare.com/' },
    { id: 'okx', name: 'OKX Wallet', detected: false, installUrl: 'https://www.okx.com/web3' },
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const refreshSolanaWallets = () => {
      const w = window as unknown as {
        phantom?: { solana?: SolanaInjectedProvider };
        solflare?: SolanaInjectedProvider;
        okxwallet?: { solana?: SolanaInjectedProvider };
        solana?: SolanaInjectedProvider;
      };
      const stdWallets = discoverWalletStandardSolana();
      const stdHas = (match: string) =>
        stdWallets.some((sw) => sw.name.toLowerCase().includes(match));

      const hasPhantom = Boolean(w.phantom?.solana || w.solana?.isPhantom || stdHas('phantom'));
      const hasSolflare = Boolean(w.solflare || stdHas('solflare'));
      const hasOkx = Boolean(w.okxwallet?.solana || stdHas('okx'));

      const list: SolanaWalletOption[] = [
        { id: 'phantom', name: 'Phantom', detected: hasPhantom, installUrl: 'https://phantom.app/' },
        { id: 'solflare', name: 'Solflare', detected: hasSolflare, installUrl: 'https://solflare.com/' },
        { id: 'okx', name: 'OKX Wallet', detected: hasOkx, installUrl: 'https://www.okx.com/web3' },
      ];

      for (const sw of stdWallets) {
        const lower = sw.name.toLowerCase();
        if (!['phantom', 'solflare', 'okx'].some((k) => lower.includes(k))) {
          list.push({
            id: lower.replace(/[^a-z0-9]+/g, '-'),
            name: sw.name,
            detected: true,
            installUrl: 'https://solana.com/ecosystem/explore?categories=wallet',
          });
        }
      }
      setAvailableWallets(list);
    };

    refreshSolanaWallets();
    let unsubscribeStd: (() => void) | undefined;
    try {
      const registry = getWallets();
      const unsubReg = registry.on('register', refreshSolanaWallets);
      const unsubUnreg = registry.on('unregister', refreshSolanaWallets);
      unsubscribeStd = () => {
        unsubReg();
        unsubUnreg();
      };
    } catch {
      // Wallet Standard registry not active
    }

    const { provider: activeProv, id: activeId } = getInjectedSolanaProvider();
    if (!activeProv) {
      return () => unsubscribeStd?.();
    }

    if (activeProv.publicKey) {
      setConnectedAddress(activeProv.publicKey.toBase58());
      setProviderId(activeProv.isSolflare ? 'solflare' : activeId);
    } else {
      void activeProv
        .connect({ onlyIfTrusted: true })
        .then((res) => {
          setConnectedAddress(res.publicKey.toBase58());
          setProviderId(activeProv.isSolflare ? 'solflare' : activeId);
        })
        .catch(() => undefined);
    }

    const onAccountChanged = (nextPk: unknown) => {
      if (nextPk && typeof (nextPk as { toBase58?: () => string }).toBase58 === 'function') {
        setConnectedAddress((nextPk as { toBase58: () => string }).toBase58());
      } else {
        setConnectedAddress(null);
        setProviderId(null);
      }
    };
    const onDisconnect = () => {
      setConnectedAddress(null);
      setProviderId(null);
    };

    activeProv.on?.('accountChanged', onAccountChanged);
    activeProv.on?.('disconnect', onDisconnect);
    return () => {
      unsubscribeStd?.();
      activeProv.removeListener?.('accountChanged', onAccountChanged);
      activeProv.removeListener?.('disconnect', onDisconnect);
    };
  }, []);

  const connect = useCallback(async (preferred = 'phantom') => {
    const { provider, id } = getInjectedSolanaProvider(preferred);
    if (provider && (preferred === id || preferred === 'phantom' || preferred === 'solflare' || preferred === 'okx')) {
      const res = await provider.connect();
      const addr = res.publicKey.toBase58();
      setConnectedAddress(addr);
      setProviderId(id);
      return { address: addr, providerId: id };
    }

    const stdMatch = discoverWalletStandardSolana().find(
      (sw) =>
        sw.name.toLowerCase().includes(preferred.toLowerCase()) ||
        sw.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') === preferred.toLowerCase()
    );
    if (stdMatch) {
      const connectFeat = (stdMatch.features as Record<string, { connect: () => Promise<{ accounts: readonly { address: string }[] }> }>)['standard:connect'];
      const connected = await connectFeat?.connect();
      const firstAddr = connected?.accounts?.[0]?.address ?? stdMatch.accounts?.[0]?.address;
      if (firstAddr) {
        setConnectedAddress(firstAddr);
        setProviderId(preferred);
        return { address: firstAddr, providerId: preferred };
      }
    }

    throw new Error(`${preferred} Solana wallet extension was not detected in this browser.`);
  }, []);

  const disconnect = useCallback(async () => {
    const { provider } = getInjectedSolanaProvider(providerId ?? 'phantom');
    if (provider) {
      await provider.disconnect().catch(() => undefined);
    } else if (providerId) {
      const stdMatch = discoverWalletStandardSolana().find(
        (sw) =>
          sw.name.toLowerCase().includes(providerId.toLowerCase()) ||
          sw.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') === providerId.toLowerCase()
      );
      const disconnectFeat = (stdMatch?.features as Record<string, { disconnect?: () => Promise<void> }> | undefined)?.['standard:disconnect'];
      await disconnectFeat?.disconnect?.().catch(() => undefined);
    }
    setConnectedAddress(null);
    setProviderId(null);
  }, [providerId]);

  const signMessage = useCallback(
    async (message: string): Promise<string> => {
      const { provider } = getInjectedSolanaProvider(providerId ?? 'phantom');
      const encoded = new TextEncoder().encode(message);
      if (provider) {
        const signed = await provider.signMessage(encoded, 'utf8');
        const sigBytes = signed instanceof Uint8Array ? signed : signed.signature;
        return bs58.encode(sigBytes);
      }

      const stdMatch = discoverWalletStandardSolana().find(
        (sw) =>
          providerId &&
          (sw.name.toLowerCase().includes(providerId.toLowerCase()) ||
            sw.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') === providerId.toLowerCase())
      );
      const signFeat = (stdMatch?.features as Record<
        string,
        { signMessage: (input: { account: unknown; message: Uint8Array }) => Promise<Array<{ signature: Uint8Array }>> }
      > | undefined)?.['solana:signMessage'];
      const account = stdMatch?.accounts?.[0];
      if (!signFeat || !account) {
        throw new Error('Solana wallet not connected.');
      }
      const result = await signFeat.signMessage({ account, message: encoded });
      const sig = result?.[0]?.signature;
      if (!sig) throw new Error('Solana wallet did not return a signature.');
      return bs58.encode(sig);
    },
    [providerId]
  );

  return (
    <SolanaWalletContext.Provider
      value={{ availableWallets, connectedAddress, providerId, connect, disconnect, signMessage }}
    >
      {children}
    </SolanaWalletContext.Provider>
  );
}

export function useSolanaWallet() {
  const ctx = useContext(SolanaWalletContext);
  if (!ctx) throw new Error('useSolanaWallet must be used inside Web3Providers');
  return ctx;
}

const queryClient = new QueryClient();

export { useKeplrWallet } from './KeplrProvider';

export function Web3Providers({ children }: { children: React.ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <SolanaProvider>
          <KeplrProvider>{children}</KeplrProvider>
        </SolanaProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
