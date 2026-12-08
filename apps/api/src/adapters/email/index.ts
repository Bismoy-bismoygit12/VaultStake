import nodemailer from 'nodemailer';
import { assertSafeExternalUrl, decryptSensitiveValue } from '../../config/crypto';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';

export type EmailProviderType = 'sandbox' | 'smtp' | 'resend' | 'sendgrid' | 'exchange_relay';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  eventType:
    | 'STAKE_CONFIRMED'
    | 'UNSTAKE_CONFIRMED'
    | 'ASSETS_RETURNED'
    | 'ASSET_PAUSED'
    | 'REWARD_SUMMARY'
    | 'ADMIN_TEST';
}

export interface ResolvedEmailConfig {
  provider: EmailProviderType;
  enabled: boolean;
  fromName: string;
  fromEmail: string;
  replyTo?: string;
  smtpHost?: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpPass?: string;
  apiUrl?: string;
  apiKey?: string;
}

export interface IEmailAdapter {
  send(message: EmailMessage): Promise<{ delivered: boolean; messageId?: string }>;
}

const VALID_PROVIDERS = new Set<string>([
  'sandbox',
  'smtp',
  'resend',
  'sendgrid',
  'exchange_relay',
]);

function safeDecrypt(enc: string | null | undefined): string | undefined {
  if (!enc) return undefined;
  try {
    return decryptSensitiveValue(enc);
  } catch {
    return undefined;
  }
}

export async function resolveEmailGatewayConfig(): Promise<ResolvedEmailConfig> {
  let dbCfg: Awaited<ReturnType<typeof prisma.emailGatewayConfig.findUnique>> = null;
  try {
    if (typeof prisma.emailGatewayConfig?.findUnique === 'function') {
      dbCfg = await prisma.emailGatewayConfig.findUnique({ where: { id: 'default' } });
    }
  } catch {
    dbCfg = null;
  }

  if (dbCfg) {
    const provider = VALID_PROVIDERS.has(dbCfg.provider)
      ? (dbCfg.provider as EmailProviderType)
      : 'sandbox';

    return {
      provider,
      enabled: dbCfg.enabled,
      fromName: dbCfg.fromName,
      fromEmail: dbCfg.fromEmail,
      replyTo: dbCfg.replyTo ?? undefined,
      smtpHost: dbCfg.smtpHost ?? undefined,
      smtpPort: dbCfg.smtpPort,
      smtpSecure: dbCfg.smtpSecure,
      smtpUser: dbCfg.smtpUser ?? undefined,
      smtpPass: safeDecrypt(dbCfg.smtpPassEnc),
      apiUrl: dbCfg.apiUrl ?? undefined,
      apiKey: safeDecrypt(dbCfg.apiKeyEnc),
    };
  }

  // Fallback to environment defaults when DB row has not been configured yet
  const envProvider =
    env.ADAPTER_MODE === 'sandbox' || env.EMAIL_PROVIDER === 'sandbox'
      ? 'sandbox'
      : env.EMAIL_PROVIDER;

  return {
    provider: VALID_PROVIDERS.has(envProvider) ? (envProvider as EmailProviderType) : 'sandbox',
    enabled: true,
    fromName: 'MyloraStake',
    fromEmail: env.EMAIL_FROM,
    smtpPort: 587,
    smtpSecure: false,
    apiUrl: env.EMAIL_API_URL,
    apiKey: env.EMAIL_API_KEY,
  };
}

export async function dispatchEmailWithConfig(
  cfg: ResolvedEmailConfig,
  message: EmailMessage
): Promise<{ delivered: boolean; messageId?: string }> {
  if (!cfg.enabled) {
    throw new Error('Email gateway is currently disabled in Admin Settings.');
  }

  const fromHeader = cfg.fromName ? `"${cfg.fromName}" <${cfg.fromEmail}>` : cfg.fromEmail;

  if (cfg.provider === 'sandbox') {
    logger.info(
      { to: message.to, subject: message.subject, eventType: message.eventType },
      'Sandbox email logged (not sent externally)'
    );
    return { delivered: true, messageId: `sbx_mail_${Date.now()}` };
  }

  if (cfg.provider === 'smtp') {
    if (!cfg.smtpHost) {
      throw new Error('SMTP host is not configured.');
    }
    await assertSafeExternalUrl(`https://${cfg.smtpHost}`, { allowHttp: true });
    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost,
      port: cfg.smtpPort,
      secure: cfg.smtpSecure,
      ...(cfg.smtpUser && cfg.smtpPass
        ? { auth: { user: cfg.smtpUser, pass: cfg.smtpPass } }
        : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });

    const info = await transporter.sendMail({
      from: fromHeader,
      to: message.to,
      replyTo: cfg.replyTo,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });

    return { delivered: true, messageId: info.messageId };
  }

  if (cfg.provider === 'resend') {
    if (!cfg.apiKey) {
      throw new Error('Resend API key is not configured.');
    }
    const endpoint = cfg.apiUrl || 'https://api.resend.com/emails';
    await assertSafeExternalUrl(endpoint, { allowHttp: env.NODE_ENV !== 'production' });
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        from: fromHeader,
        to: [message.to],
        ...(cfg.replyTo ? { reply_to: cfg.replyTo } : {}),
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Resend API error (${res.status}): ${errText.slice(0, 200)}`);
    }
    const data = (await res.json()) as { id?: string };
    return { delivered: true, messageId: data.id };
  }

  if (cfg.provider === 'sendgrid') {
    if (!cfg.apiKey) {
      throw new Error('SendGrid API key is not configured.');
    }
    const endpoint = cfg.apiUrl || 'https://api.sendgrid.com/v3/mail/send';
    await assertSafeExternalUrl(endpoint, { allowHttp: env.NODE_ENV !== 'production' });
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: message.to }] }],
        from: { email: cfg.fromEmail, name: cfg.fromName },
        ...(cfg.replyTo ? { reply_to: { email: cfg.replyTo } } : {}),
        subject: message.subject,
        content: [
          { type: 'text/plain', value: message.text },
          { type: 'text/html', value: message.html },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`SendGrid API error (${res.status}): ${errText.slice(0, 200)}`);
    }
    return {
      delivered: true,
      messageId: res.headers.get('x-message-id') ?? `sg_${Date.now()}`,
    };
  }

  // exchange_relay
  if (!cfg.apiUrl || !cfg.apiKey) {
    throw new Error('Relay API URL and API key must be configured.');
  }
  await assertSafeExternalUrl(cfg.apiUrl, { allowHttp: env.NODE_ENV !== 'production' });
  const res = await fetch(cfg.apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      from: fromHeader,
      ...message,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Email relay failed with status ${res.status}`);
  }
  const data = (await res.json()) as { messageId?: string };
  return { delivered: true, messageId: data.messageId };
}

class DynamicEmailAdapter implements IEmailAdapter {
  async send(message: EmailMessage) {
    const cfg = await resolveEmailGatewayConfig();
    return dispatchEmailWithConfig(cfg, message);
  }
}

export const emailAdapter: IEmailAdapter = new DynamicEmailAdapter();
