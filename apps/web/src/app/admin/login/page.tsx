'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Lock, Shield } from 'lucide-react';
import { useAdmin } from '@/components/admin/AdminContext';
import { ApiError, apiFetch } from '@/lib/api';

export default function AdminLoginPage() {
  const router = useRouter();
  const { refreshAdmin, notify } = useAdmin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [twoFaCode, setTwoFaCode] = useState('');
  const [requiresTwoFa, setRequiresTwoFa] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ requiresTwoFa?: boolean }>('/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          password,
          ...(requiresTwoFa && twoFaCode ? { twoFaCode: twoFaCode.trim() } : {}),
        }),
      });

      if (res.requiresTwoFa) {
        setRequiresTwoFa(true);
        notify('warning', 'Two-factor authentication code required.');
        return;
      }

      await refreshAdmin();
      notify('success', 'Signed in to MyloraStake Admin Console.');
      router.replace('/admin');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? `Unable to sign in: ${err.message}`
            : 'Unable to sign in.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <div className="panel-card w-full max-w-md p-6 sm:p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--primary)] text-[var(--primary-text)]">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-[var(--text-main)]">
              MyloraStake Admin Login
            </h1>
            <p className="text-xs text-[var(--text-muted)]">
              Protected administrative authentication
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 text-xs">
          <div>
            <label className="mb-1.5 block font-medium text-[var(--text-main)]">
              Administrator Email
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@mylorastake.com"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm text-[var(--text-main)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>

          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="font-medium text-[var(--text-main)]">Password</label>
              <Link
                href="/admin/forgot-password"
                className="text-[11px] text-[var(--brand)] hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm text-[var(--text-main)] focus:border-[var(--brand)] focus:outline-none"
            />
          </div>

          {requiresTwoFa ? (
            <div>
              <label className="mb-1.5 block font-medium text-[var(--warning)]">
                2FA Authenticator Code
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={twoFaCode}
                onChange={(e) => setTwoFaCode(e.target.value)}
                placeholder="6-digit TOTP code"
                className="w-full rounded-lg border border-[var(--warning)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm tracking-widest tabular-nums focus:outline-none"
              />
            </div>
          ) : null}

          {error ? (
            <div className="rounded-lg border border-[#F6465D]/35 bg-[#F6465D]/10 p-3 text-xs text-[var(--danger)]">
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-[var(--primary)] py-2.5 text-sm font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)] disabled:opacity-50"
          >
            <Lock className="h-4 w-4" />
            <span>{submitting ? 'Signing in...' : 'Sign In to Admin Console'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
