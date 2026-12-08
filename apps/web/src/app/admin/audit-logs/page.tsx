'use client';

import React, { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { useAdmin } from '@/components/admin/AdminContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface AuditRow {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
  ipAddress: string | null;
  createdAt: string;
  admin: { email: string; fullName: string; role: string };
}

interface LoginAttemptRow {
  id: string;
  email: string;
  ipAddress: string | null;
  success: boolean;
  failureReason: string | null;
  createdAt: string;
}

export default function AdminAuditLogsPage() {
  const { notify } = useAdmin();
  const [q, setQ] = useState('');
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [attempts, setAttempts] = useState<LoginAttemptRow[]>([]);

  useEffect(() => {
    const query = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
    Promise.all([
      apiFetch<AuditRow[]>(`/admin/audit-logs${query}`),
      apiFetch<{ loginAttempts: LoginAttemptRow[] }>('/admin/ops/security/logs'),
    ])
      .then(([auditList, sec]) => {
        setLogs(auditList);
        setAttempts(sec.loginAttempts);
      })
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Unable to load audit logs'));
  }, [q, notify]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold sm:text-2xl">Read-Only Audit & Login Logs</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Immutable log of administrator logins, failed attempts, user changes, CMS edits, and settings updates.
        </p>
      </div>

      <div className="panel-card p-4 text-xs">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter audit logs by action, target type, or ID..."
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-2 pl-9 pr-3"
          />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel-card min-w-0 space-y-2.5 p-4 sm:p-5 text-xs">
          <h2 className="text-sm font-semibold">Administrator Actions</h2>
          {logs.map((l) => (
            <div
              key={l.id}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-all font-semibold text-[var(--brand)]">{l.action}</span>
                <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                  {new Date(l.createdAt).toLocaleString()}
                </span>
              </div>
              <p className="mt-1 break-all text-[11px] text-[var(--text-muted)]">
                {l.admin.email} ({l.admin.role}) → {l.targetType}:{l.targetId} • IP:{' '}
                {l.ipAddress ?? 'local'}
              </p>
            </div>
          ))}
        </section>

        <section className="panel-card min-w-0 space-y-2.5 p-4 sm:p-5 text-xs">
          <h2 className="text-sm font-semibold">Login Attempt Monitoring</h2>
          {attempts.map((a) => (
            <div
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="break-all font-semibold">{a.email}</p>
                <p className="break-words text-[11px] text-[var(--text-muted)]">
                  IP: {a.ipAddress ?? 'local'} • {new Date(a.createdAt).toLocaleString()}
                  {a.failureReason ? ` • ${a.failureReason}` : ''}
                </p>
              </div>
              <StatusBadge status={a.success ? 'CONFIRMED' : 'FAILED'} />
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
