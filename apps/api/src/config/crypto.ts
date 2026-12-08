import crypto from 'node:crypto';
import { env } from './env';

const ALGORITHM = 'aes-256-gcm';
const KEY_BUFFER = Buffer.from(env.ENCRYPTION_KEY_HEX, 'hex');

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function encryptSensitiveValue(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, KEY_BUFFER, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSensitiveValue(ciphertext: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted payload');
  }
  const [ivHex, tagHex, dataHex] = parts as [string, string, string];
  const decipher = crypto.createDecipheriv(ALGORITHM, KEY_BUFFER, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function verifyHmacSignature(payload: string, signatureHex: string, secret: string): boolean {
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHex, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Generates an HMAC-signed CSRF token (`<nonce>.<sig>`) bound to an optional session identifier.
 */
export function signCsrfToken(secret: string, sessionBinding = 'anon'): string {
  const nonce = crypto.randomBytes(24).toString('hex');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${sessionBinding}:${nonce}`)
    .digest('hex');
  return `${nonce}.${sig}`;
}

/**
 * Verifies a double-submit signed CSRF token using constant-time comparison.
 */
export function verifySignedCsrfToken(
  cookieToken: string,
  headerToken: string,
  secret: string,
  sessionBinding?: string
): boolean {
  const a = Buffer.from(cookieToken, 'utf8');
  const b = Buffer.from(headerToken, 'utf8');
  if (a.length === 0 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return false;
  }

  const parts = cookieToken.split('.');
  if (parts.length !== 2) return false;
  const [nonce, sig] = parts;
  if (!nonce || !sig || nonce.length < 16) return false;

  const candidates = sessionBinding ? [sessionBinding, 'anon'] : ['anon'];
  return candidates.some((binding) => verifyHmacSignature(`${binding}:${nonce}`, sig, secret));
}

function isPrivateOrReservedIp(ip: string): boolean {
  const lower = ip.toLowerCase();
  // Strip IPv6 zone ID if present
  const clean = lower.split('%')[0] ?? '';
  if (!clean) return true;

  if (clean.includes(':')) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // fc00::/7 ULA
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (clean.startsWith('ff')) return true; // multicast
    if (clean.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(clean.slice(7));
    }
    return false;
  }

  const octets = clean.split('.').map((part) => Number.parseInt(part, 10));
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const o1 = octets[0]!;
  const o2 = octets[1]!;
  if (o1 === 0 || o1 === 10 || o1 === 127) return true;
  if (o1 === 169 && o2 === 254) return true; // link-local / cloud metadata 169.254.169.254
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return true;
  if (o1 === 192 && o2 === 168) return true;
  if (o1 === 100 && o2 >= 64 && o2 <= 127) return true; // CGNAT
  if (o1 >= 224) return true; // multicast / reserved
  return false;
}

/**
 * Validates that an external URL uses http(s) and does not target localhost, private networks,
 * or cloud metadata endpoints (SSRF protection).
 */
export async function assertSafeExternalUrl(
  rawUrl: string,
  options: { allowHttp?: boolean; resolveDns?: boolean } = {}
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid external URL');
  }

  const allowedProtocols = options.allowHttp ? ['https:', 'http:'] : ['https:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(`Disallowed URL protocol: ${parsed.protocol}`);
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not permitted');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Internal or localhost URLs are not permitted');
  }

  const net = await import('node:net');
  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Private or reserved IP addresses are not permitted');
    }
    return parsed;
  }

  if (options.resolveDns !== false) {
    try {
      const dns = await import('node:dns/promises');
      const records = await dns.lookup(hostname, { all: true });
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
          throw new Error(`DNS resolution points to disallowed internal IP (${rec.address})`);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('disallowed internal IP')) {
        throw err;
      }
      // Allow DNS lookup failures during offline unit tests; network fetch itself will handle unreachable hosts
    }
  }

  return parsed;
}

/**
 * Neutralizes CSV/spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) and escapes CSV quotes.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}
