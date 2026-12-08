'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ChainEcosystemType } from '@staking/shared';

export interface KeplrKeyInfo {
  name: string;
  algo: string;
  pubKey: Uint8Array;
  address: Uint8Array;
  bech32Address: string;
  isNanoLedger?: boolean;
  isKeystone?: boolean;
}

export interface KeplrStdSignature {
  pub_key: {
    type: string;
    value: string;
  };
  signature: string;
}

export interface KeplrWindowProvider {
  enable(chainIds: string | string[]): Promise<void>;
  disable?(chainIds?: string | string[]): Promise<void>;
  getKey(chainId: string): Promise<KeplrKeyInfo>;
  signArbitrary(
    chainId: string,
    signer: string,
    data: string | Uint8Array
  ): Promise<KeplrStdSignature>;
}

declare global {
  interface Window {
    keplr?: KeplrWindowProvider;
    leap?: KeplrWindowProvider;
  }
}

export type CosmosProviderId = 'keplr' | 'leap';

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export interface KeplrContextValue {
  ecosystem: ChainEcosystemType;
  detected: boolean;
  detectedProviders: { keplr: boolean; leap: boolean };
  activeProviderId: CosmosProviderId;
  connectedAddress: string | null;
  accountName: string | null;
  publicKeyBase64: string | null;
  chainId: string;
  isNanoLedger: boolean;
  connect: (
    chainId?: string,
    providerId?: CosmosProviderId
  ) => Promise<{
    address: string;
    publicKeyBase64: string;
    chainId: string;
    accountName: string;
    providerId: CosmosProviderId;
  }>;
  disconnect: () => Promise<void>;
  signArbitraryMessage: (
    message: string,
    targetChainId?: string,
    overrideAddress?: string,
    providerId?: CosmosProviderId
  ) => Promise<{ signature: string; pubKey: string }>;
  refreshDetection: () => boolean;
}

const DEFAULT_COSMOS_CHAIN_ID = 'cosmoshub-4';

const KeplrWalletContext = createContext<KeplrContextValue | undefined>(undefined);

function resolveCosmosExtension(providerId: CosmosProviderId): KeplrWindowProvider | undefined {
  if (typeof window === 'undefined') return undefined;
  return providerId === 'leap' ? window.leap : window.keplr;
}

export function KeplrProvider({ children }: { children: React.ReactNode }) {
  const [detected, setDetected] = useState(false);
  const [detectedProviders, setDetectedProviders] = useState<{ keplr: boolean; leap: boolean }>({
    keplr: false,
    leap: false,
  });
  const [activeProviderId, setActiveProviderId] = useState<CosmosProviderId>('keplr');
  const [connectedAddress, setConnectedAddress] = useState<string | null>(null);
  const [accountName, setAccountName] = useState<string | null>(null);
  const [publicKeyBase64, setPublicKeyBase64] = useState<string | null>(null);
  const [chainId, setChainId] = useState<string>(DEFAULT_COSMOS_CHAIN_ID);
  const [isNanoLedger, setIsNanoLedger] = useState(false);

  const refreshDetection = useCallback((): boolean => {
    if (typeof window === 'undefined') return false;
    const hasKeplr = Boolean(window.keplr);
    const hasLeap = Boolean(window.leap);
    setDetectedProviders((prev) =>
      prev.keplr === hasKeplr && prev.leap === hasLeap ? prev : { keplr: hasKeplr, leap: hasLeap },
    );
    const present = hasKeplr || hasLeap;
    setDetected(present);
    return present;
  }, []);

  useEffect(() => {
    refreshDetection();
    if (typeof window === 'undefined') return;
    const onLoad = () => {
      refreshDetection();
    };
    window.addEventListener('load', onLoad);
    window.addEventListener('focus', onLoad);
    const timer = setTimeout(refreshDetection, 400);
    return () => {
      window.removeEventListener('load', onLoad);
      window.removeEventListener('focus', onLoad);
      clearTimeout(timer);
    };
  }, [refreshDetection]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeystoreChange = async () => {
      const ext = resolveCosmosExtension(activeProviderId);
      if (!ext || !connectedAddress) return;
      try {
        const key = await ext.getKey(chainId);
        setConnectedAddress(key.bech32Address);
        setAccountName(key.name);
        setPublicKeyBase64(uint8ToBase64(key.pubKey));
        setIsNanoLedger(Boolean(key.isNanoLedger));
      } catch {
        setConnectedAddress(null);
        setAccountName(null);
        setPublicKeyBase64(null);
      }
    };

    window.addEventListener('keplr_keystorechange', onKeystoreChange);
    window.addEventListener('leap_keystorechange', onKeystoreChange);
    return () => {
      window.removeEventListener('keplr_keystorechange', onKeystoreChange);
      window.removeEventListener('leap_keystorechange', onKeystoreChange);
    };
  }, [activeProviderId, connectedAddress, chainId]);

  const connect = useCallback(
    async (targetChainId: string = DEFAULT_COSMOS_CHAIN_ID, providerId: CosmosProviderId = 'keplr') => {
      const ext = resolveCosmosExtension(providerId);
      const label = providerId === 'leap' ? 'Leap Cosmos' : 'Keplr';
      if (!ext) {
        throw new Error(
          `${label} wallet extension was not detected in this browser. Install ${label} and refresh to connect.`
        );
      }
      await ext.enable(targetChainId);
      const key = await ext.getKey(targetChainId);
      const pubB64 = uint8ToBase64(key.pubKey);
      refreshDetection();
      setActiveProviderId(providerId);
      setChainId(targetChainId);
      setConnectedAddress(key.bech32Address);
      setAccountName(key.name);
      setPublicKeyBase64(pubB64);
      setIsNanoLedger(Boolean(key.isNanoLedger));

      return {
        address: key.bech32Address,
        publicKeyBase64: pubB64,
        chainId: targetChainId,
        accountName: key.name,
        providerId,
      };
    },
    [refreshDetection]
  );

  const disconnect = useCallback(async () => {
    const ext = resolveCosmosExtension(activeProviderId);
    if (ext?.disable) {
      await ext.disable(chainId).catch(() => undefined);
    }
    setConnectedAddress(null);
    setAccountName(null);
    setPublicKeyBase64(null);
    setIsNanoLedger(false);
  }, [activeProviderId, chainId]);

  const signArbitraryMessage = useCallback(
    async (
      message: string,
      targetChainId: string = chainId,
      overrideAddress?: string,
      providerId: CosmosProviderId = activeProviderId
    ) => {
      const ext = resolveCosmosExtension(providerId);
      const signer = overrideAddress || connectedAddress;
      if (!ext || !signer) {
        throw new Error('Cosmos wallet is not connected.');
      }
      const signed = await ext.signArbitrary(targetChainId, signer, message);
      return {
        signature: signed.signature,
        pubKey: signed.pub_key.value,
      };
    },
    [activeProviderId, chainId, connectedAddress]
  );

  return (
    <KeplrWalletContext.Provider
      value={{
        ecosystem: 'COSMOS',
        detected,
        detectedProviders,
        activeProviderId,
        connectedAddress,
        accountName,
        publicKeyBase64,
        chainId,
        isNanoLedger,
        connect,
        disconnect,
        signArbitraryMessage,
        refreshDetection,
      }}
    >
      {children}
    </KeplrWalletContext.Provider>
  );
}

export function useKeplrWallet(): KeplrContextValue {
  const ctx = useContext(KeplrWalletContext);
  if (!ctx) throw new Error('useKeplrWallet must be used inside Web3Providers');
  return ctx;
}
