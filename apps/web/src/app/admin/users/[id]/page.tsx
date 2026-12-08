'use client';

import React, { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAdmin } from '@/components/admin/AdminContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface UserDetailPayload {
  id: string;
  exchangeUserId: string;
  fullName: string;
  email: string;
  countryCode: string;
  accountStatus: 'ACTIVE' | 'RESTRICTED' | 'SUSPENDED';
  kycStatus: 'VERIFIED' | 'PENDING' | 'REJECTED';
  isStakingRestricted: boolean;
  restrictionReason: string | null;
  createdAt: string;
  lastSyncedAt: string;
  ssoSessions: Array<{ id: string; ipAddress: string | null; createdAt: string }>;
  securityEvents: Array<{
    id: string;
    eventType: string;
    description: string;
    createdAt: string;
  }>;
  supportTickets: Array<{
    id: string;
    ticketNumber: string;
    subject: string;
    status: string;
    createdAt: string;
  }>;
  adminNotes: Array<{
    id: string;
    note: string;
    createdAt: string;
    admin: { email: string; fullName: string };
  }>;
  positions: Array<{
    id: string;
    stakedAmount: string;
    status: string;
    asset: { ticker: string };
  }>;
}

export default function AdminUserDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { notify, confirmAction } = useAdmin();
  const [user, setUser] = useState<UserDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [reason, setReason] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [kycChoice, setKycChoice] = useState<'VERIFIED' | 'PENDING' | 'REJECTED'>('VERIFIED');
  const [kycNote, setKycNote] = useState('');

  function loadUser() {
    setLoading(true);
    apiFetch<UserDetailPayload>(`/admin/users/manage/${id}`)
      .then((u) => {
        setUser(u);
        setKycChoice(u.kycStatus);
      })
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Unable to load user'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadUser();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (loading) return <div className="panel-card h-64 animate-pulse" />;
  if (!user) return <div className="panel-card p-6 text-xs">User not found.</div>;

  function updateAccountStatus(
    accountStatus: 'ACTIVE' | 'RESTRICTED' | 'SUSPENDED',
    stakingRestricted?: boolean
  ) {
    if (!reason.trim() || reason.trim().length < 3) {
      notify('warning', 'Please enter a reason (min 3 characters) first.');
      return;
    }
    confirmAction({
      title: `Confirm Account Status Change -> ${accountStatus}`,
      message: `Update ${user?.email} account status to ${accountStatus}? This will be recorded in the Admin Audit Log.`,
      destructive: accountStatus === 'SUSPENDED',
      confirmLabel: 'Apply Change',
      onConfirm: async () => {
        await apiFetch(`/admin/users/manage/${id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({
            accountStatus,
            ...(stakingRestricted !== undefined
              ? { isStakingRestricted: stakingRestricted }
              : {}),
            reason: reason.trim(),
          }),
        });
        notify('success', `User status updated to ${accountStatus}.`);
        setReason('');
        loadUser();
      },
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Link href="/admin/users" className="text-xs text-[var(--brand)] hover:underline">
            ← Back to User Management
          </Link>
          <h1 className="mt-1 break-words text-xl font-bold">{user.fullName}</h1>
          <p className="break-all text-xs text-[var(--text-muted)]">
            {user.email} • ID: {user.exchangeUserId} • Country: {user.countryCode}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <StatusBadge status={user.accountStatus} />
          <StatusBadge status={user.kycStatus} />
        </div>
      </div>

      {/* Administrative Controls */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel-card min-w-0 space-y-3 p-4 sm:p-5 text-xs">
          <h2 className="text-sm font-semibold">Account Controls</h2>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Required reason for status change..."
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => updateAccountStatus('ACTIVE', false)}
              className="rounded-md bg-[var(--success)] px-3.5 py-2 font-semibold text-[var(--primary-text)]"
            >
              Reactivate Account
            </button>
            <button
              type="button"
              onClick={() => updateAccountStatus('RESTRICTED', true)}
              className="rounded-lg bg-[var(--warning)] px-3.5 py-2 font-semibold text-black"
            >
              Restrict Account
            </button>
            <button
              type="button"
              onClick={() => updateAccountStatus('SUSPENDED', true)}
              className="rounded-lg bg-[var(--negative)] px-3.5 py-2 font-semibold text-white"
            >
              Suspend Account
            </button>
          </div>
        </section>

        <section className="panel-card min-w-0 space-y-3 p-4 sm:p-5 text-xs">
          <h2 className="text-sm font-semibold">Verification (KYC) Review</h2>
          <div className="flex flex-wrap gap-2">
            <select
              value={kycChoice}
              onChange={(e) =>
                setKycChoice(e.target.value as 'VERIFIED' | 'PENDING' | 'REJECTED')
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
            >
              <option value="VERIFIED">VERIFIED</option>
              <option value="PENDING">PENDING</option>
              <option value="REJECTED">REJECTED</option>
            </select>
            <input
              type="text"
              value={kycNote}
              onChange={(e) => setKycNote(e.target.value)}
              placeholder="Verification review note..."
              className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
            />
            <button
              type="button"
              onClick={() =>
                void apiFetch(`/admin/users/manage/${id}/verification`, {
                  method: 'PATCH',
                  body: JSON.stringify({ kycStatus: kycChoice, note: kycNote || 'Admin review' }),
                })
                  .then(() => {
                    notify('success', 'KYC status updated.');
                    setKycNote('');
                    loadUser();
                  })
                  .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed'))
              }
              className="shrink-0 rounded-md bg-[var(--primary)] px-4 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
            >
              Save Review
            </button>
          </div>
        </section>
      </div>

      {/* Internal Notes & Security Events */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel-card min-w-0 space-y-3 p-4 sm:p-5 text-xs">
          <h2 className="text-sm font-semibold">Internal Administrative Notes</h2>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="Add internal note..."
              className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
            />
            <button
              type="button"
              onClick={() =>
                void apiFetch(`/admin/users/manage/${id}/notes`, {
                  method: 'POST',
                  body: JSON.stringify({ note: noteInput }),
                })
                  .then(() => {
                    setNoteInput('');
                    notify('success', 'Internal note added.');
                    loadUser();
                  })
                  .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed'))
              }
              className="shrink-0 rounded-md bg-[var(--primary)] px-4 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
            >
              Add Note
            </button>
          </div>
          <div className="space-y-2">
            {user.adminNotes.map((n) => (
              <div
                key={n.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
              >
                <p className="break-words">{n.note}</p>
                <p className="mt-1 break-all text-[10px] text-[var(--text-muted)]">
                  {n.admin.email} • {new Date(n.createdAt).toLocaleString()}
                </p>
              </div>
            ))}
          </div>
        </section>

        <section className="panel-card min-w-0 space-y-3 p-4 sm:p-5 text-xs">
          <h2 className="text-sm font-semibold">Login Activity & Security Events</h2>
          {user.ssoSessions.map((s) => (
            <div
              key={s.id}
              className="break-words rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5"
            >
              <span className="font-semibold">SSO Login</span> • IP: {s.ipAddress ?? 'Unknown'} •{' '}
              {new Date(s.createdAt).toLocaleString()}
            </div>
          ))}
          {user.securityEvents.map((ev) => (
            <div
              key={ev.id}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5"
            >
              <p className="break-words font-semibold text-[var(--warning)]">{ev.eventType}</p>
              <p className="break-words text-[11px] text-[var(--text-muted)]">{ev.description}</p>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
