'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { useAdmin } from '@/components/admin/AdminContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface AdminUserRow {
  id: string;
  exchangeUserId: string;
  fullName: string;
  email: string;
  countryCode: string;
  accountStatus: string;
  kycStatus: string;
  isStakingRestricted: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  positionsCount: number;
  ticketsCount: number;
}

function UsersContent() {
  const searchParams = useSearchParams();
  const { notify } = useAdmin();

  const [q, setQ] = useState('');
  const [accountStatus, setAccountStatus] = useState(
    searchParams.get('accountStatus') ?? ''
  );
  const [kycStatus, setKycStatus] = useState(searchParams.get('kycStatus') ?? '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<AdminUserRow[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setAccountStatus(searchParams.get('accountStatus') ?? '');
    setKycStatus(searchParams.get('kycStatus') ?? '');
    setPage(1);
  }, [searchParams]);

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), limit: '20' });
    if (q.trim()) params.set('q', q.trim());
    if (accountStatus) params.set('accountStatus', accountStatus);
    if (kycStatus) params.set('kycStatus', kycStatus);
    if (from) params.set('from', from);
    if (to) params.set('to', to);

    setLoading(true);
    apiFetch<{ items: AdminUserRow[]; pagination: { totalPages: number } }>(
      `/admin/users/manage?${params.toString()}`
    )
      .then((res) => {
        setItems(res.items);
        setTotalPages(Math.max(1, res.pagination.totalPages));
      })
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load users'))
      .finally(() => setLoading(false));
  }, [q, accountStatus, kycStatus, from, to, page, notify]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold sm:text-2xl">User Management</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Inspect user accounts, verification queues, activity history, and internal admin notes.
        </p>
      </div>

      {/* Filters */}
      <div className="panel-card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-2">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
          <input
            type="text"
            value={q}
            onChange={(e) => {
              setPage(1);
              setQ(e.target.value);
            }}
            placeholder="Search name, email, or user ID..."
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-2 pl-9 pr-3 text-xs"
          />
        </div>

        <select
          value={accountStatus}
          onChange={(e) => {
            setPage(1);
            setAccountStatus(e.target.value);
          }}
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
        >
          <option value="">All Account Statuses</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="SUSPENDED">SUSPENDED</option>
          <option value="RESTRICTED">RESTRICTED</option>
        </select>

        <select
          value={kycStatus}
          onChange={(e) => {
            setPage(1);
            setKycStatus(e.target.value);
          }}
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
        >
          <option value="">All KYC Statuses</option>
          <option value="VERIFIED">VERIFIED</option>
          <option value="PENDING">PENDING</option>
          <option value="REJECTED">REJECTED</option>
        </select>

        <div className="grid grid-cols-2 gap-2 sm:col-span-2 lg:col-span-1">
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-2 text-[11px]"
          />
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-2 text-[11px]"
          />
        </div>
      </div>

      {/* Desktop Table & Mobile Cards */}
      <div className="panel-card p-4 sm:p-5">
        {loading ? (
          <div className="h-40 animate-pulse" />
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--text-muted)]">
            No users matched the selected filters.
          </p>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[740px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2 pr-3 font-medium">User</th>
                    <th className="py-2 pr-3 font-medium">User ID</th>
                    <th className="py-2 pr-3 font-medium">Registered</th>
                    <th className="py-2 pr-3 font-medium">Account</th>
                    <th className="py-2 pr-3 font-medium">KYC</th>
                    <th className="py-2 pr-3 font-medium">Last Login</th>
                    <th className="py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {items.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 pr-3">
                        <p className="font-semibold">{u.fullName}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">{u.email}</p>
                      </td>
                      <td className="py-3 pr-3 font-mono text-[11px]">{u.exchangeUserId}</td>
                      <td className="py-3 pr-3 text-[var(--text-muted)]">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-3 pr-3">
                        <StatusBadge status={u.accountStatus} />
                      </td>
                      <td className="py-3 pr-3">
                        <StatusBadge status={u.kycStatus} />
                      </td>
                      <td className="py-3 pr-3 text-[var(--text-muted)]">
                        {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}
                      </td>
                      <td className="py-3 text-right">
                        <Link
                          href={`/admin/users/${u.id}`}
                          className="rounded bg-[var(--bg-canvas)] px-3 py-1.5 font-semibold text-[var(--brand)] hover:underline"
                        >
                          Manage
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="space-y-3 md:hidden">
              {items.map((u) => (
                <Link
                  key={u.id}
                  href={`/admin/users/${u.id}`}
                  className="block rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{u.fullName}</p>
                      <p className="break-all text-[11px] text-[var(--text-muted)]">{u.email}</p>
                    </div>
                    <StatusBadge status={u.accountStatus} />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>KYC: {u.kycStatus}</span>
                    <span className="font-semibold text-[var(--brand)]">Open Profile →</span>
                  </div>
                </Link>
              ))}
            </div>

            <div className="mt-4 flex items-center justify-between text-xs">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-[var(--border-subtle)] px-3 py-1.5 disabled:opacity-40"
              >
                Previous
              </button>
              <span className="text-[var(--text-muted)]">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded border border-[var(--border-subtle)] px-3 py-1.5 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function AdminUsersPage() {
  return (
    <Suspense fallback={<div className="panel-card h-48 animate-pulse" />}>
      <UsersContent />
    </Suspense>
  );
}
