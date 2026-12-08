'use client';

import type { ChainEcosystemType, WalletConnectorId } from '@staking/shared';

export interface WalletAdapterDescriptor {
  id: WalletConnectorId['id'];
  name: string;
  ecosystem: ChainEcosystemType;
  signatureStandard: string;
  installUrl: string;
  supportsSignIn: boolean;
  supportsOnChainStaking: boolean;
}

export const SUPPORTED_WALLET_REGISTRY: WalletAdapterDescriptor[] = [
  {
    id: 'metamask',
    name: 'MetaMask',
    ecosystem: 'EVM',
    signatureStandard: 'EIP-6963 / EIP-4361 SIWE',
    installUrl: 'https://metamask.io/download/',
    supportsSignIn: true,
    supportsOnChainStaking: true,
  },
  {
    id: 'trustwallet',
    name: 'Trust Wallet',
    ecosystem: 'EVM',
    signatureStandard: 'EIP-6963 / EIP-4361 SIWE',
    installUrl: 'https://trustwallet.com/browser-extension',
    supportsSignIn: true,
    supportsOnChainStaking: true,
  },
  {
    id: 'okx',
    name: 'OKX Wallet',
    ecosystem: 'EVM',
    signatureStandard: 'EIP-6963 / EIP-4361 SIWE',
    installUrl: 'https://www.okx.com/web3',
    supportsSignIn: true,
    supportsOnChainStaking: true,
  },
  {
    id: 'coinbase',
    name: 'Coinbase Wallet',
    ecosystem: 'EVM',
    signatureStandard: 'Coinbase SDK / EIP-4361 SIWE',
    installUrl: 'https://www.coinbase.com/wallet/downloads',
    supportsSignIn: true,
    supportsOnChainStaking: true,
  },
  {
    id: 'rabby',
    name: 'Rabby Wallet',
    ecosystem: 'EVM',
    signatureStandard: 'EIP-6963 / EIP-4361 SIWE',
    installUrl: 'https://rabby.io/',
    supportsSignIn: true,
    supportsOnChainStaking: true,
  },
  {
    id: 'safepal',
    name: 'SafePal',
    ecosystem: 'EVM',
    signatureStandard: 'EIP-6963 / EIP-4361 SIWE',
    installUrl: 'https://www.safepal.com/extension',
    supportsSignIn: true,
    supportsOnChainStaking: true,
  },
  {
    id: 'walletconnect',
    name: 'WalletConnect',
    ecosystem: 'EVM',
    signatureStandard: 'Mobile QR / EIP-4361 SIWE',
    installUrl: 'https://walletconnect.com/',
    supportsSignIn: true,
    supportsOnChainStaking: true,
  },
  {
    id: 'phantom',
    name: 'Phantom',
    ecosystem: 'SOLANA',
    signatureStandard: 'Ed25519 Off-Chain Sign-In',
    installUrl: 'https://phantom.app/',
    supportsSignIn: true,
    supportsOnChainStaking: false,
  },
  {
    id: 'solflare',
    name: 'Solflare',
    ecosystem: 'SOLANA',
    signatureStandard: 'Ed25519 Off-Chain Sign-In',
    installUrl: 'https://solflare.com/',
    supportsSignIn: true,
    supportsOnChainStaking: false,
  },
  {
    id: 'keplr',
    name: 'Keplr',
    ecosystem: 'COSMOS',
    signatureStandard: 'Cosmos ADR-036 Secp256k1',
    installUrl: 'https://www.keplr.app/get',
    supportsSignIn: true,
    supportsOnChainStaking: false,
  },
  {
    id: 'leap',
    name: 'Leap Cosmos',
    ecosystem: 'COSMOS',
    signatureStandard: 'Cosmos ADR-036 Secp256k1',
    installUrl: 'https://www.leapwallet.io/download',
    supportsSignIn: true,
    supportsOnChainStaking: false,
  },
  {
    id: 'unisat',
    name: 'Unisat / Bitcoin Watch',
    ecosystem: 'BITCOIN',
    signatureStandard: 'Read-Only Address Link',
    installUrl: 'https://unisat.io/',
    supportsSignIn: false,
    supportsOnChainStaking: false,
  },
  {
    id: 'eternl',
    name: 'Eternl / Cardano Watch',
    ecosystem: 'CARDANO',
    signatureStandard: 'Read-Only Address Link',
    installUrl: 'https://eternl.io/',
    supportsSignIn: false,
    supportsOnChainStaking: false,
  },
  {
    id: 'talisman',
    name: 'Talisman / Polkadot Watch',
    ecosystem: 'POLKADOT',
    signatureStandard: 'Read-Only Address Link',
    installUrl: 'https://www.talisman.xyz/',
    supportsSignIn: false,
    supportsOnChainStaking: false,
  },
];

export function getWalletsByEcosystem(ecosystem: ChainEcosystemType): WalletAdapterDescriptor[] {
  return SUPPORTED_WALLET_REGISTRY.filter((w) => w.ecosystem === ecosystem);
}
