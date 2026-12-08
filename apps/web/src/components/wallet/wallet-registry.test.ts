import { describe, expect, it } from 'vitest';
import { getWalletsByEcosystem, SUPPORTED_WALLET_REGISTRY } from './wallet-registry';

describe('Modular Wallet Adapter Registry', () => {
  it('registers EVM, Solana, and Cosmos (Keplr) wallet descriptors without conflicts', () => {
    expect(SUPPORTED_WALLET_REGISTRY.length).toBeGreaterThanOrEqual(7);

    const evmIds = getWalletsByEcosystem('EVM').map((w) => w.id);
    expect(evmIds).toContain('metamask');
    expect(evmIds).toContain('trustwallet');
    expect(evmIds).toContain('safepal');
    expect(evmIds).toContain('walletconnect');

    const solIds = getWalletsByEcosystem('SOLANA').map((w) => w.id);
    expect(solIds).toContain('phantom');
    expect(solIds).toContain('solflare');

    const cosmosWallets = getWalletsByEcosystem('COSMOS');
    expect(cosmosWallets.map((w) => w.id)).toContain('keplr');
    expect(cosmosWallets[0]?.signatureStandard).toContain('ADR-036');
  });
});
