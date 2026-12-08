'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, Mail, Send, ShieldCheck, XCircle } from 'lucide-react';
import { useAdmin } from '@/components/admin/AdminContext';
import { apiFetch } from '@/lib/api';

type ProviderId = 'sandbox' | 'smtp' | 'resend' | 'sendgrid' | 'exchange_relay';

interface EmailGatewayState {
  provider: ProviderId;
  enabled: boolean;
  fromName: string;
  fromEmail: string;
  replyTo: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  hasSmtpPass: boolean;
  apiUrl: string;
  hasApiKey: boolean;
  lastTestedAt: string | null;
  lastTestStatus: 'SUCCESS' | 'FAILED' | null;
  lastTestError: string | null;
}

const PROVIDERS: Array<{ id: ProviderId; label: string; desc: string }> = [
  { id: 'smtp', label: 'SMTP Server', desc: 'Gmail, AWS SES, Zoho, Brevo, or custom SMTP' },
  { id: 'resend', label: 'Resend API', desc: 'Modern transactional email REST API' },
  { id: 'sendgrid', label: 'SendGrid API', desc: 'Twilio SendGrid v3 mail API' },
  { id: 'exchange_relay', label: 'Exchange Relay', desc: 'Custom internal HTTP mail webhook' },
  { id: 'sandbox', label: 'Sandbox (Dev)', desc: 'Log emails locally without external delivery' },
];

export default function AdminEmailGatewayPage() {
  const { admin, notify } = useAdmin();
  const [form, setForm] = useState<EmailGatewayState | null>(null);
  const [smtpPassInput, setSmtpPassInput] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [clearSmtpPass, setClearSmtpPass] = useState(false);
  const [clearApiKey, setClearApiKey] = useState(false);
  const [saving, setSaving] = useState(false);

  const [testTo, setTestTo] = useState('');
  const [testSubject, setTestSubject] = useState('MyloraStake Email Gateway Test');
  const [testing, setTesting] = useState(false);

  function loadConfig() {
    apiFetch<EmailGatewayState>('/admin/ops/email-gateway')
      .then((data) => {
        setForm(data);
        if (!testTo && admin?.email) {
          setTestTo(admin.email);
        }
      })
      .catch((err) =>
        notify('error', err instanceof Error ? err.message : 'Failed to load email gateway config')
      );
  }

  useEffect(() => {
    loadConfig();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!testTo && admin?.email) {
      setTestTo(admin.email);
    }
  }, [admin?.email, testTo]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form || saving) return;
    setSaving(true);
    try {
      const updated = await apiFetch<EmailGatewayState>('/admin/ops/email-gateway', {
        method: 'PUT',
        body: JSON.stringify({
          provider: form.provider,
          enabled: form.enabled,
          fromName: form.fromName,
          fromEmail: form.fromEmail,
          replyTo: form.replyTo.trim() || null,
          smtpHost: form.smtpHost.trim() || null,
          smtpPort: Number(form.smtpPort) || 587,
          smtpSecure: form.smtpSecure,
          smtpUser: form.smtpUser.trim() || null,
          ...(smtpPassInput ? { smtpPass: smtpPassInput } : {}),
          ...(clearSmtpPass ? { clearSmtpPass: true } : {}),
          apiUrl: form.apiUrl.trim() || null,
          ...(apiKeyInput ? { apiKey: apiKeyInput } : {}),
          ...(clearApiKey ? { clearApiKey: true } : {}),
        }),
      });
      setForm(updated);
      setSmtpPassInput('');
      setApiKeyInput('');
      setClearSmtpPass(false);
      setClearApiKey(false);
      notify('success', 'Email gateway configuration encrypted & saved.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save email gateway config');
    } finally {
      setSaving(false);
    }
  }

  async function handleSendTest(e: React.FormEvent) {
    e.preventDefault();
    if (!testTo.trim() || testing) return;
    setTesting(true);
    try {
      const res = await apiFetch<{ messageId: string | null; testedAt: string }>(
        '/admin/ops/email-gateway/test',
        {
          method: 'POST',
          body: JSON.stringify({
            to: testTo.trim(),
            subject: testSubject.trim() || 'MyloraStake Email Gateway Test',
          }),
        }
      );
      notify('success', `Test email sent cleanly${res.messageId ? ` (${res.messageId})` : ''}.`);
      loadConfig();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Test email failed');
      loadConfig();
    } finally {
      setTesting(false);
    }
  }

  if (!form) {
    return <div className="panel-card h-72 animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold sm:text-2xl">Email Gateway Settings</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Dynamically configure SMTP, Resend, SendGrid, or Relay providers with AES-256-GCM
            encrypted credentials stored in PostgreSQL.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <ShieldCheck className="h-4 w-4 text-[var(--success)]" />
          <span className="text-[var(--text-muted)]">Secrets encrypted at rest</span>
        </div>
      </div>

      {/* Main Config Form */}
      <form onSubmit={(e) => void handleSave(e)} className="space-y-5 text-xs">
        {/* Provider Selection */}
        <section className="panel-card space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">1. Select Email Provider</h2>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                className="h-4 w-4 accent-[var(--primary)]"
              />
              <span>Gateway Enabled</span>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {PROVIDERS.map((p) => {
              const active = form.provider === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setForm({ ...form, provider: p.id })}
                  className={`rounded-lg border p-3 text-left transition ${
                    active
                      ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--text)]'
                      : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:border-[var(--primary)]/50 hover:text-[var(--text)]'
                  }`}
                >
                  <p className={`font-semibold ${active ? 'text-[var(--primary)]' : ''}`}>
                    {p.label}
                  </p>
                  <p className="mt-1 text-[11px] leading-snug opacity-85">{p.desc}</p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Sender Identity */}
        <section className="panel-card grid gap-4 p-5 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-[var(--text-muted)]">Sender Name</label>
            <input
              type="text"
              required
              value={form.fromName}
              onChange={(e) => setForm({ ...form, fromName: e.target.value })}
              placeholder="MyloraStake"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[var(--text-muted)]">Sender Email (From)</label>
            <input
              type="email"
              required
              value={form.fromEmail}
              onChange={(e) => setForm({ ...form, fromEmail: e.target.value })}
              placeholder="noreply@mylorastake.com"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[var(--text-muted)]">Reply-To Email (Optional)</label>
            <input
              type="email"
              value={form.replyTo}
              onChange={(e) => setForm({ ...form, replyTo: e.target.value })}
              placeholder="support@mylorastake.com"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
            />
          </div>
        </section>

        {/* SMTP Fields */}
        {form.provider === 'smtp' ? (
          <section className="panel-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">2. SMTP Credentials</h2>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      smtpHost: 'smtp.gmail.com',
                      smtpPort: 587,
                      smtpSecure: false,
                    })
                  }
                  className="rounded border border-[var(--border)] bg-[var(--chip)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--primary)]"
                >
                  Preset: Gmail TLS (587)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      smtpHost: 'smtp.gmail.com',
                      smtpPort: 465,
                      smtpSecure: true,
                    })
                  }
                  className="rounded border border-[var(--border)] bg-[var(--chip)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--primary)]"
                >
                  Preset: Gmail SSL (465)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      smtpHost: 'smtp-relay.brevo.com',
                      smtpPort: 587,
                      smtpSecure: false,
                    })
                  }
                  className="rounded border border-[var(--border)] bg-[var(--chip)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--primary)]"
                >
                  Preset: Brevo (587)
                </button>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              <div className="lg:col-span-2">
                <label className="mb-1 block text-[var(--text-muted)]">SMTP Host</label>
                <input
                  type="text"
                  required
                  value={form.smtpHost}
                  onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
                  placeholder="smtp.gmail.com"
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-muted)]">SMTP Port</label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  required
                  value={form.smtpPort}
                  onChange={(e) => setForm({ ...form, smtpPort: Number(e.target.value) })}
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] tabular-nums focus:border-[var(--primary)] focus:outline-none"
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="flex cursor-pointer items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={form.smtpSecure}
                    onChange={(e) => setForm({ ...form, smtpSecure: e.target.checked })}
                    className="h-4 w-4 accent-[var(--primary)]"
                  />
                  <span>Use Direct SSL (Port 465)</span>
                </label>
              </div>

              <div className="lg:col-span-2">
                <label className="mb-1 block text-[var(--text-muted)]">SMTP Username / Email</label>
                <input
                  type="text"
                  value={form.smtpUser}
                  onChange={(e) => setForm({ ...form, smtpUser: e.target.value })}
                  placeholder="yourname@gmail.com"
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                />
              </div>
              <div className="lg:col-span-2">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[var(--text-muted)]">
                    SMTP Password / App Password
                  </label>
                  {form.hasSmtpPass ? (
                    <button
                      type="button"
                      onClick={() => setClearSmtpPass((v) => !v)}
                      className={`shrink-0 text-[11px] ${
                        clearSmtpPass ? 'text-[var(--danger)]' : 'text-[var(--primary)]'
                      } hover:underline`}
                    >
                      {clearSmtpPass ? 'Will clear on save' : 'Stored • Clear?'}
                    </button>
                  ) : null}
                </div>
                <input
                  type="password"
                  value={smtpPassInput}
                  onChange={(e) => setSmtpPassInput(e.target.value)}
                  placeholder={
                    form.hasSmtpPass
                      ? '•••••••• (leave blank to keep existing password)'
                      : 'Enter SMTP password or 16-char Gmail App Password'
                  }
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                />
              </div>
            </div>
          </section>
        ) : null}

        {/* API Key / Webhook Providers */}
        {form.provider === 'resend' ||
        form.provider === 'sendgrid' ||
        form.provider === 'exchange_relay' ? (
          <section className="panel-card space-y-4 p-5">
            <h2 className="text-sm font-semibold">
              2. {PROVIDERS.find((p) => p.id === form.provider)?.label} Credentials
            </h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[var(--text-muted)]">API Key / Bearer Token</label>
                  {form.hasApiKey ? (
                    <button
                      type="button"
                      onClick={() => setClearApiKey((v) => !v)}
                      className={`shrink-0 text-[11px] ${
                        clearApiKey ? 'text-[var(--danger)]' : 'text-[var(--primary)]'
                      } hover:underline`}
                    >
                      {clearApiKey ? 'Will clear on save' : 'Stored • Clear?'}
                    </button>
                  ) : null}
                </div>
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={
                    form.hasApiKey
                      ? '•••••••• (leave blank to keep existing API key)'
                      : 'Enter provider API key'
                  }
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-muted)]">
                  API Endpoint URL{' '}
                  {form.provider === 'exchange_relay' ? '(Required)' : '(Optional override)'}
                </label>
                <input
                  type="url"
                  required={form.provider === 'exchange_relay'}
                  value={form.apiUrl}
                  onChange={(e) => setForm({ ...form, apiUrl: e.target.value })}
                  placeholder={
                    form.provider === 'resend'
                      ? 'https://api.resend.com/emails'
                      : form.provider === 'sendgrid'
                        ? 'https://api.sendgrid.com/v3/mail/send'
                        : 'https://api.exchange.example.com/internal/v1/email/send'
                  }
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                />
              </div>
            </div>
          </section>
        ) : null}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-md bg-[var(--primary)] px-6 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)] disabled:opacity-50"
          >
            <Mail className="h-4 w-4" />
            <span>{saving ? 'Saving...' : 'Save Email Gateway'}</span>
          </button>
        </div>
      </form>

      {/* Send Test Email Section */}
      <section className="panel-card space-y-4 p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">3. Verify & Send Test Email</h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Save your changes above first, then send a test email to confirm live connectivity.
            </p>
          </div>
          {form.lastTestStatus ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                form.lastTestStatus === 'SUCCESS'
                  ? 'border-[#0ECB81]/35 bg-[#0ECB81]/15 text-[var(--success)]'
                  : 'border-[#F6465D]/35 bg-[#F6465D]/15 text-[var(--danger)]'
              }`}
            >
              {form.lastTestStatus === 'SUCCESS' ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <XCircle className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="break-words">
                Last test: {form.lastTestStatus} (
                {form.lastTestedAt ? new Date(form.lastTestedAt).toLocaleString() : ''})
              </span>
            </span>
          ) : null}
        </div>

        {form.lastTestStatus === 'FAILED' && form.lastTestError ? (
          <div className="break-words rounded-md border border-[#F6465D]/35 bg-[#F6465D]/10 p-3 text-[11px] text-[var(--danger)]">
            Last error: {form.lastTestError}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSendTest(e)} className="grid gap-3 md:grid-cols-3">
          <input
            type="email"
            required
            value={testTo}
            onChange={(e) => setTestTo(e.target.value)}
            placeholder="Recipient email (e.g. bismoybalaxyz@gmail.com)"
            className="min-h-[42px] w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
          />
          <input
            type="text"
            value={testSubject}
            onChange={(e) => setTestSubject(e.target.value)}
            placeholder="Test subject"
            className="min-h-[42px] w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={testing}
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-md border border-[var(--primary)] bg-[var(--primary)]/15 px-4 py-2 font-semibold text-[var(--primary)] hover:bg-[var(--primary)] hover:text-[var(--primary-text)] disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            <span>{testing ? 'Sending Test...' : 'Send Test Email'}</span>
          </button>
        </form>
      </section>
    </div>
  );
}
