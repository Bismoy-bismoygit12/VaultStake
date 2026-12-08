'use client';

import React, { useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin/AdminContext';
import { apiFetch } from '@/lib/api';

interface ActiveSessionRow {
  id: string;
  ipAddress: string | null;
  lastActivityAt: string;
  expiresAt: string;
  admin: { email: string; fullName: string; role: string };
}

export default function AdminSecuritySettingsPage() {
  const { admin, refreshAdmin, notify } = useAdmin();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [disablePass, setDisablePass] = useState('');
  const [sessions, setSessions] = useState<ActiveSessionRow[]>([]);

  function loadSessions() {
    apiFetch<{ activeSessions: ActiveSessionRow[] }>('/admin/ops/security/logs')
      .then((res) => setSessions(res.activeSessions))
      .catch(() => undefined);
  }

  useEffect(() => {
    loadSessions();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold sm:text-2xl">Security Settings</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Manage your administrator password, two-factor authentication, and active sessions.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Change Password */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void apiFetch('/admin/auth/change-password', {
              method: 'POST',
              body: JSON.stringify({ currentPassword, newPassword }),
            })
              .then(() => {
                setCurrentPassword('');
                setNewPassword('');
                notify('success', 'Admin password updated.');
              })
              .catch((err) => notify('error', err instanceof Error ? err.message : 'Failed'));
          }}
          className="panel-card min-w-0 space-y-3 p-4 sm:p-5 text-xs"
        >
          <h2 className="text-sm font-semibold">Change Administrator Password</h2>
          <input
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Current Password"
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
          <input
            type="password"
            required
            minLength={10}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New Password (min 10 chars)"
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
          <button
            type="submit"
            className="rounded-md bg-[var(--primary)] px-4 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
          >
            Update Password
          </button>
        </form>

        {/* TOTP 2FA */}
        <div className="panel-card min-w-0 space-y-3 p-4 sm:p-5 text-xs">
          <h2 className="text-sm font-semibold">
            Two-Factor Authentication ({admin?.twoFaEnabled ? 'Enabled' : 'Disabled'})
          </h2>
          {!admin?.twoFaEnabled ? (
            <>
              <button
                type="button"
                onClick={() =>
                  void apiFetch<{ secret: string }>('/admin/auth/2fa/setup', { method: 'POST' })
                    .then((res) => setTotpSecret(res.secret))
                    .catch((err) => notify('error', err instanceof Error ? err.message : 'Error'))
                }
                className="rounded-md bg-[var(--primary)] px-4 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
              >
                Generate 2FA Secret
              </button>
              {totpSecret ? (
                <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Add this secret to your authenticator app:
                  </p>
                  <p className="break-all font-mono font-bold text-[var(--warning)]">{totpSecret}</p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="6-digit code"
                      className="min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-1.5"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void apiFetch('/admin/auth/2fa/enable', {
                          method: 'POST',
                          body: JSON.stringify({ code: totpCode }),
                        })
                          .then(async () => {
                            setTotpSecret(null);
                            setTotpCode('');
                            await refreshAdmin();
                            notify('success', '2FA enabled.');
                          })
                          .catch((err) =>
                            notify('error', err instanceof Error ? err.message : 'Invalid code')
                          )
                      }
                      className="shrink-0 rounded-md bg-[var(--success)] px-3 py-1.5 font-semibold text-[var(--primary-text)]"
                    >
                      Verify & Enable
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <div className="flex flex-wrap gap-2">
              <input
                type="password"
                value={disablePass}
                onChange={(e) => setDisablePass(e.target.value)}
                placeholder="Confirm password to disable 2FA"
                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              />
              <button
                type="button"
                onClick={() =>
                  void apiFetch('/admin/auth/2fa/disable', {
                    method: 'POST',
                    body: JSON.stringify({ password: disablePass }),
                  })
                    .then(async () => {
                      setDisablePass('');
                      await refreshAdmin();
                      notify('warning', '2FA disabled.');
                    })
                    .catch((err) => notify('error', err instanceof Error ? err.message : 'Error'))
                }
                className="shrink-0 rounded-lg bg-[var(--negative)] px-4 py-2 font-semibold text-white"
              >
                Disable 2FA
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Active Admin Sessions */}
      <section className="panel-card space-y-2.5 p-5 text-xs">
        <h2 className="text-sm font-semibold">Active Administrator Sessions</h2>
        {sessions.map((s) => (
          <div
            key={s.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
          >
            <div className="min-w-0 flex-1">
              <p className="break-all font-semibold">
                {s.admin.email} ({s.admin.role})
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                IP: {s.ipAddress ?? 'local'} • Last active:{' '}
                {new Date(s.lastActivityAt).toLocaleString()} • Expires:{' '}
                {new Date(s.expiresAt).toLocaleString()}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                void apiFetch(`/admin/ops/security/sessions/${s.id}/revoke`, {
                  method: 'POST',
                })
                  .then(() => {
                    notify('success', 'Session revoked.');
                    loadSessions();
                  })
                  .catch((err) => notify('error', err instanceof Error ? err.message : 'Forbidden'))
              }
              className="rounded border border-[var(--negative)] px-3 py-1 text-[var(--negative)]"
            >
              Revoke
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
