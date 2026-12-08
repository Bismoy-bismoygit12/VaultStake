'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { KeyRound } from 'lucide-react';
import { ApiError, apiFetch } from '@/lib/api';

function ForgotPasswordForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const tokenFromUrl = searchParams.get('token') ?? '';

  const [email, setEmail] = useState('');
  const [token, setToken] = useState(tokenFromUrl);
  const [newPassword, setNewPassword] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function requestReset(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ message: string }>('/admin/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      setStatusMsg(res.message);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to send reset request.');
    } finally {
      setSubmitting(false);
    }
  }

  async function completeReset(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/admin/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: token.trim(), newPassword }),
      });
      setStatusMsg('Password reset complete. Redirecting to login...');
      setTimeout(() => router.push('/admin/login'), 1500);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Password reset failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <div className="panel-card w-full max-w-md p-6 sm:p-8 shadow-2xl">
        <div className="mb-5 flex items-center gap-2.5">
          <KeyRound className="h-5 w-5 shrink-0 text-[var(--brand)]" />
          <h1 className="text-lg font-bold">
            {tokenFromUrl ? 'Set New Admin Password' : 'Reset Admin Password'}
          </h1>
        </div>

        {!tokenFromUrl ? (
          <form onSubmit={(e) => void requestReset(e)} className="space-y-4 text-xs">
            <p className="text-[var(--text-muted)]">
              Enter your authorized administrator email to receive a 30-minute reset link.
            </p>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="bismoybalaxyz@gmail.com"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm"
            />
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-md bg-[var(--primary)] py-2.5 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)] disabled:opacity-50"
            >
              {submitting ? 'Sending...' : 'Request Password Reset'}
            </button>
          </form>
        ) : (
          <form onSubmit={(e) => void completeReset(e)} className="space-y-4 text-xs">
            <input
              type="text"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Reset Token"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 font-mono text-xs"
            />
            <input
              type="password"
              required
              minLength={10}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 10 chars)"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm"
            />
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-md bg-[var(--success)] py-2.5 font-semibold text-[var(--primary-text)] disabled:opacity-50"
            >
              {submitting ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        )}

        {statusMsg ? <p className="mt-4 text-xs text-[var(--positive)]">{statusMsg}</p> : null}
        {errorMsg ? <p className="mt-4 text-xs text-[var(--negative)]">{errorMsg}</p> : null}

        <div className="mt-5 border-t border-[var(--border-subtle)] pt-3 text-center text-xs">
          <Link href="/admin/login" className="text-[var(--brand)] hover:underline">
            ← Back to Admin Login
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function AdminForgotPasswordPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs">Loading...</div>}>
      <ForgotPasswordForm />
    </Suspense>
  );
}
