'use client';

import React, { useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin/AdminContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface AdminRow {
  id: string;
  email: string;
  fullName: string;
  role: 'SUPER_ADMIN' | 'OPS_FINANCE' | 'SUPPORT_CONTENT';
  permissionsJson: string[] | null;
  twoFaEnabled: boolean;
  isActive: boolean;
  lastLoginAt: string | null;
}

export default function AdminManagementPage() {
  const { admin: currentAdmin, notify, confirmAction } = useAdmin();
  const [list, setList] = useState<AdminRow[]>([]);
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'SUPER_ADMIN' | 'OPS_FINANCE' | 'SUPPORT_CONTENT'>('SUPPORT_CONTENT');
  const [permissions, setPermissions] = useState('cms:edit, support:reply');

  function loadAdmins() {
    apiFetch<AdminRow[]>('/admin/ops/admins')
      .then(setList)
      .catch((e) =>
        notify('error', e instanceof Error ? e.message : 'Only Super Admins can manage administrators')
      );
  }

  useEffect(() => {
    loadAdmins();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createAdmin(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/admin/ops/admins', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          fullName: fullName.trim(),
          password,
          role,
          permissions: permissions
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean),
        }),
      });
      setEmail('');
      setFullName('');
      setPassword('');
      notify('success', 'Administrator account created.');
      loadAdmins();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create admin');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold sm:text-2xl">Administrator Management</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Create authorized administrator accounts, assign roles/permissions, and control access.
        </p>
      </div>

      <form onSubmit={(e) => void createAdmin(e)} className="panel-card grid gap-3 p-4 sm:p-5 text-xs sm:grid-cols-2 lg:grid-cols-5">
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Admin Email"
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
        />
        <input
          type="text"
          required
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          placeholder="Full Name"
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
        />
        <input
          type="password"
          required
          minLength={10}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Initial Password (min 10 chars)"
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
        />
        <select
          value={role}
          onChange={(e) =>
            setRole(e.target.value as 'SUPER_ADMIN' | 'OPS_FINANCE' | 'SUPPORT_CONTENT')
          }
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
        >
          <option value="SUPER_ADMIN">SUPER_ADMIN</option>
          <option value="OPS_FINANCE">OPS_FINANCE</option>
          <option value="SUPPORT_CONTENT">SUPPORT_CONTENT</option>
        </select>
        <button
          type="submit"
          className="w-full rounded-md bg-[var(--primary)] px-4 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
        >
          Create Admin
        </button>
        <input
          type="text"
          value={permissions}
          onChange={(e) => setPermissions(e.target.value)}
          placeholder="Comma-separated permissions (e.g. cms:edit, users:review)"
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 sm:col-span-2 lg:col-span-5"
        />
      </form>

      <div className="panel-card space-y-2.5 p-4 sm:p-5 text-xs">
        {list.map((a) => (
          <div
            key={a.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5"
          >
            <div className="min-w-0 flex-1">
              <p className="break-all font-semibold">
                {a.fullName} ({a.email})
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Role: {a.role} • 2FA: {a.twoFaEnabled ? 'Enabled' : 'Off'} • Last login:{' '}
                {a.lastLoginAt ? new Date(a.lastLoginAt).toLocaleString() : 'Never'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={a.isActive ? 'ACTIVE' : 'FAILED'} />
              <select
                value={a.role}
                onChange={(e) =>
                  void apiFetch(`/admin/ops/admins/${a.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ role: e.target.value }),
                  })
                    .then(() => {
                      notify('success', 'Role updated.');
                      loadAdmins();
                    })
                    .catch((err) => notify('error', err instanceof Error ? err.message : 'Error'))
                }
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1"
              >
                <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                <option value="OPS_FINANCE">OPS_FINANCE</option>
                <option value="SUPPORT_CONTENT">SUPPORT_CONTENT</option>
              </select>
              {a.id !== currentAdmin?.id ? (
                <button
                  type="button"
                  onClick={() =>
                    confirmAction({
                      title: `${a.isActive ? 'Disable' : 'Enable'} Administrator`,
                      message: `${a.isActive ? 'Disable' : 'Re-enable'} ${a.email}?`,
                      destructive: a.isActive,
                      onConfirm: async () => {
                        await apiFetch(`/admin/ops/admins/${a.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ isActive: !a.isActive }),
                        });
                        notify('success', 'Admin account status updated.');
                        loadAdmins();
                      },
                    })
                  }
                  className="rounded border border-[var(--border-subtle)] px-3 py-1 font-medium text-[var(--negative)]"
                >
                  {a.isActive ? 'Disable' : 'Enable'}
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
