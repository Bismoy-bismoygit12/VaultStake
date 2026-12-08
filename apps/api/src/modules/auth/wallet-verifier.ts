import { secp256k1 } from '@noble/curves/secp256k1';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { sha256 } from '@noble/hashes/sha256';
import { bech32 } from '@scure/base';
import { ChainEcosystem } from '@prisma/client';
import { PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { getAddress, isAddress, verifyMessage, type Hex } from 'viem';
import { createSiweMessage, parseSiweMessage, validateSiweMessage } from 'viem/siwe';
import { AppError } from '../../middleware/errorHandler';

export interface WalletNoncePayloadInput {
  address: string;
  checksum: string;
  chainId?: number | null;
  domain: string;
  nonce: string;
  uri: string;
  issuedAt: Date;
  expiresAt: Date;
}

export interface WalletSignatureVerifyInput {
  normalized: string;
  checksum: string;
  message: string;
  signature: string;
  publicKey?: string;
  expectedDomain: string;
  expectedNonce: string;
}

export interface ChainWalletAuthVerifier {
  ecosystem: ChainEcosystem;
  normalizeAddress(address: string): { normalized: string; checksum: string };
  buildChallengeMessage(input: WalletNoncePayloadInput): string;
  parseChallengeMetadata(message: string): { nonce: string; domain: string };
  verifySignature(input: WalletSignatureVerifyInput): Promise<boolean>;
}

const ALLOWED_COSMOS_PREFIXES = new Set([
  'cosmos',
  'osmo',
  'celestia',
  'inj',
  'juno',
  'stars',
  'akash',
  'stride',
  'noble',
  'neutron',
  'dydx',
]);

function decodeSolanaSignature(sig: string): Uint8Array {
  const trimmed = sig.trim();
  if (/^[0-9a-fA-F]{128}$/.test(trimmed)) {
    return new Uint8Array(Buffer.from(trimmed, 'hex'));
  }
  try {
    const decoded = bs58.decode(trimmed);
    if (decoded.length === 64) return decoded;
  } catch {
    // Fall through to base64
  }
  const b64 = Buffer.from(trimmed, 'base64');
  if (b64.length === 64) return new Uint8Array(b64);
  throw new AppError(400, 'WALLET_SIGNATURE_INVALID', 'Malformed Solana signature encoding.');
}

/**
 * Constructs canonical Cosmos ADR-036 Amino StdSignDoc for arbitrary message verification.
 * Field order & zero-whitespace JSON serialization matches Keplr `signArbitrary`.
 */
export function buildCosmosAdr036SignDocBytes(signerAddress: string, message: string): Uint8Array {
  const dataBase64 = Buffer.from(message, 'utf8').toString('base64');
  const signDoc = {
    account_number: '0',
    chain_id: '',
    fee: { amount: [], gas: '0' },
    memo: '',
    msgs: [
      {
        type: 'sign/MsgSignData',
        value: {
          data: dataBase64,
          signer: signerAddress,
        },
      },
    ],
    sequence: '0',
  };
  return new TextEncoder().encode(JSON.stringify(signDoc));
}

function parseCosmosEnvelope(
  signatureInput: string,
  explicitPublicKey?: string
): { sigBytes: Uint8Array; pubKeyBytes: Uint8Array } {
  let rawSig = signatureInput.trim();
  let rawPub = explicitPublicKey?.trim();

  if (rawSig.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawSig) as {
        signature?: string;
        pubKey?: string;
        pub_key?: { type?: string; value?: string };
      };
      if (parsed.signature) rawSig = parsed.signature.trim();
      if (!rawPub) rawPub = parsed.pub_key?.value?.trim() || parsed.pubKey?.trim();
    } catch {
      throw new AppError(400, 'WALLET_SIGNATURE_INVALID', 'Malformed Cosmos signature JSON payload.');
    }
  }

  if (!rawPub) {
    throw new AppError(
      400,
      'COSMOS_PUBLIC_KEY_REQUIRED',
      'Compressed secp256k1 public key is required for Cosmos ADR-036 authentication.'
    );
  }

  const sigBytes = Buffer.from(rawSig, 'base64');
  const pubKeyBytes = Buffer.from(rawPub, 'base64');

  if (sigBytes.length !== 64) {
    throw new AppError(401, 'WALLET_SIGNATURE_INVALID', 'Cosmos signature must be 64 compact secp256k1 bytes.');
  }
  if (pubKeyBytes.length !== 33) {
    throw new AppError(401, 'WALLET_SIGNATURE_INVALID', 'Cosmos public key must be 33-byte compressed secp256k1.');
  }

  return {
    sigBytes: new Uint8Array(sigBytes),
    pubKeyBytes: new Uint8Array(pubKeyBytes),
  };
}

export const EvmWalletAuthVerifier: ChainWalletAuthVerifier = {
  ecosystem: ChainEcosystem.EVM,
  normalizeAddress(address) {
    const trimmed = address.trim();
    if (!isAddress(trimmed)) {
      throw new AppError(400, 'INVALID_WALLET_ADDRESS', 'Invalid EVM Ethereum-compatible address.');
    }
    const checksum = getAddress(trimmed);
    return { normalized: checksum.toLowerCase(), checksum };
  },
  buildChallengeMessage(input) {
    return createSiweMessage({
      address: input.checksum as `0x${string}`,
      chainId: input.chainId ?? 1,
      domain: input.domain,
      nonce: input.nonce,
      uri: input.uri,
      version: '1',
      issuedAt: input.issuedAt,
      expirationTime: input.expiresAt,
      statement: 'Sign in to MyloraStake to prove ownership of your wallet. No transaction or fee is executed.',
    });
  },
  parseChallengeMetadata(message) {
    const parsed = parseSiweMessage(message);
    if (!parsed.nonce || !parsed.address || !parsed.domain) {
      throw new AppError(401, 'WALLET_SIGNATURE_INVALID', 'Invalid EIP-4361 SIWE message.');
    }
    return { nonce: parsed.nonce, domain: parsed.domain };
  },
  async verifySignature(input) {
    const parsed = parseSiweMessage(input.message);
    const siweFieldsValid = validateSiweMessage({
      message: parsed,
      address: input.checksum as `0x${string}`,
      domain: input.expectedDomain,
      nonce: input.expectedNonce,
    });
    if (!siweFieldsValid) return false;

    return verifyMessage({
      address: input.checksum as `0x${string}`,
      message: input.message,
      signature: input.signature as Hex,
    }).catch(() => false);
  },
};

export const SolanaWalletAuthVerifier: ChainWalletAuthVerifier = {
  ecosystem: ChainEcosystem.SOLANA,
  normalizeAddress(address) {
    const trimmed = address.trim();
    try {
      const pk = new PublicKey(trimmed);
      const b58 = pk.toBase58();
      return { normalized: b58, checksum: b58 };
    } catch {
      throw new AppError(400, 'INVALID_WALLET_ADDRESS', 'Invalid Solana public key address format.');
    }
  },
  buildChallengeMessage(input) {
    return [
      `${input.domain} wants you to sign in with your Solana account:`,
      input.checksum,
      '',
      'Sign in to MyloraStake to prove ownership of your wallet. No transaction or fee is executed.',
      '',
      `URI: ${input.uri}`,
      `Nonce: ${input.nonce}`,
      `Issued At: ${input.issuedAt.toISOString()}`,
      `Expiration Time: ${input.expiresAt.toISOString()}`,
    ].join('\n');
  },
  parseChallengeMetadata(message) {
    const nonceMatch = message.match(/^Nonce:\s*([a-zA-Z0-9]+)$/m);
    const domainMatch = message.match(/^([^\s]+)\s+wants you to sign in with your Solana account:/m);
    if (!nonceMatch?.[1] || !domainMatch?.[1]) {
      throw new AppError(401, 'WALLET_SIGNATURE_INVALID', 'Invalid Solana sign-in challenge format.');
    }
    return { nonce: nonceMatch[1], domain: domainMatch[1] };
  },
  async verifySignature(input) {
    const pubkey = new PublicKey(input.checksum);
    const sigBytes = decodeSolanaSignature(input.signature);
    const msgBytes = new TextEncoder().encode(input.message);
    return nacl.sign.detached.verify(msgBytes, sigBytes, pubkey.toBytes());
  },
};

export const CosmosWalletAuthVerifier: ChainWalletAuthVerifier = {
  ecosystem: ChainEcosystem.COSMOS,
  normalizeAddress(address) {
    const trimmed = address.trim().toLowerCase();
    try {
      const decoded = bech32.decode(trimmed as `${string}1${string}`);
      if (!ALLOWED_COSMOS_PREFIXES.has(decoded.prefix)) {
        throw new AppError(400, 'INVALID_WALLET_ADDRESS', `Unsupported Cosmos Bech32 prefix "${decoded.prefix}".`);
      }
      const bytes = bech32.fromWords(decoded.words);
      if (bytes.length !== 20 && bytes.length !== 32) {
        throw new AppError(400, 'INVALID_WALLET_ADDRESS', 'Invalid Cosmos Bech32 payload length.');
      }
      const canonical = bech32.encode(decoded.prefix, decoded.words);
      return { normalized: canonical, checksum: canonical };
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(400, 'INVALID_WALLET_ADDRESS', 'Invalid Cosmos Bech32 wallet address format.');
    }
  },
  buildChallengeMessage(input) {
    return [
      `${input.domain} wants you to sign in with your Cosmos account:`,
      input.checksum,
      '',
      'Sign in to MyloraStake via Keplr ADR-036 to prove ownership of your wallet. No transaction or fee is executed.',
      '',
      `URI: ${input.uri}`,
      `Nonce: ${input.nonce}`,
      `Issued At: ${input.issuedAt.toISOString()}`,
      `Expiration Time: ${input.expiresAt.toISOString()}`,
    ].join('\n');
  },
  parseChallengeMetadata(message) {
    const nonceMatch = message.match(/^Nonce:\s*([a-zA-Z0-9]+)$/m);
    const domainMatch = message.match(/^([^\s]+)\s+wants you to sign in with your Cosmos account:/m);
    if (!nonceMatch?.[1] || !domainMatch?.[1]) {
      throw new AppError(401, 'WALLET_SIGNATURE_INVALID', 'Invalid Cosmos ADR-036 sign-in challenge format.');
    }
    return { nonce: nonceMatch[1], domain: domainMatch[1] };
  },
  async verifySignature(input) {
    const { sigBytes, pubKeyBytes } = parseCosmosEnvelope(input.signature, input.publicKey);
    const decoded = bech32.decode(input.checksum as `${string}1${string}`);

    // Verify public key deterministically hashes to the claimed Bech32 address
    const keyHash = ripemd160(sha256(pubKeyBytes));
    const derivedAddress = bech32.encode(decoded.prefix, bech32.toWords(keyHash));
    if (derivedAddress !== input.normalized) {
      throw new AppError(
        401,
        'WALLET_SIGNATURE_INVALID',
        'Cosmos public key does not match the claimed wallet address.'
      );
    }

    const adr036Bytes = buildCosmosAdr036SignDocBytes(input.checksum, input.message);
    const digest = sha256(adr036Bytes);
    try {
      return secp256k1.verify(sigBytes, digest, pubKeyBytes);
    } catch {
      return false;
    }
  },
};

const VERIFIER_REGISTRY: Partial<Record<ChainEcosystem, ChainWalletAuthVerifier>> = {
  [ChainEcosystem.EVM]: EvmWalletAuthVerifier,
  [ChainEcosystem.SOLANA]: SolanaWalletAuthVerifier,
  [ChainEcosystem.COSMOS]: CosmosWalletAuthVerifier,
};

export function getWalletAuthVerifier(chainType: ChainEcosystem): ChainWalletAuthVerifier {
  const verifier = VERIFIER_REGISTRY[chainType];
  if (!verifier) {
    throw new AppError(400, 'UNSUPPORTED_CHAIN_ECOSYSTEM', `Unsupported wallet ecosystem: ${chainType}`);
  }
  return verifier;
}
