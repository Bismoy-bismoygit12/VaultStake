'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { io } from 'socket.io-client';
import { SOCKET_EVENTS } from '@staking/shared';
import { apiFetch, SOCKET_URL } from '@/lib/api';

export interface AdminProfile {
  id: string;
  email: string;
  fullName: string;
  role: 'SUPER_ADMIN' | 'OPS_FINANCE' | 'SUPPORT_CONTENT';
  twoFaEnabled: boolean;
  permissions: string[];
  lastLoginAt?: string | null;
}

interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'warning';
  message: string;
}

interface ConfirmDialogState {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => Promise<void> | void;
}

interface AdminContextValue {
  admin: AdminProfile | null;
  loading: boolean;
  refreshAdmin: () => Promise<void>;
  logout: () => Promise<void>;
  notify: (type: ToastItem['type'], message: string) => void;
  confirmAction: (opts: Omit<ConfirmDialogState, 'open'>) => void;
}

const AdminContext = createContext<AdminContextValue | undefined>(undefined);

export function AdminProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [admin, setAdmin] = useState<AdminProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const notify = useCallback((type: ToastItem['type'], message: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshAdmin = useCallback(async () => {
    try {
      const me = await apiFetch<AdminProfile>('/admin/auth/me');
      setAdmin(me);
    } catch {
      setAdmin(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAdmin();
  }, [refreshAdmin]);

  useEffect(() => {
    if (loading) return;
    const isPublicAdminAuth =
      pathname === '/admin/login' || pathname === '/admin/forgot-password';
    if (!admin && !isPublicAdminAuth) {
      router.replace('/admin/login');
    }
  }, [admin, loading, pathname, router]);

  useEffect(() => {
    if (!admin) return;
    const s = io(SOCKET_URL, { withCredentials: true });
    s.on(SOCKET_EVENTS.ADMIN_OPERATION_FAILED, (p: { reason?: string }) => {
      notify('error', `Staking operation alert: ${p.reason ?? 'Requires reconciliation'}`);
    });
    s.on(SOCKET_EVENTS.ADMIN_RECONCILIATION_ALERT, () => {
      notify('warning', 'Ledger reconciliation discrepancy detected');
    });
    return () => {
      s.disconnect();
    };
  }, [admin, notify]);

  const logout = useCallback(async () => {
    await apiFetch('/admin/auth/logout', { method: 'POST' }).catch(() => undefined);
    setAdmin(null);
    router.replace('/admin/login');
  }, [router]);

  const confirmAction = useCallback((opts: Omit<ConfirmDialogState, 'open'>) => {
    setConfirmState({ ...opts, open: true });
  }, []);

  return (
    <AdminContext.Provider
      value={{ admin, loading, refreshAdmin, logout, notify, confirmAction }}
    >
      {children}

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="rounded-lg border px-4 py-3 text-xs font-medium shadow-xl"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor:
                toast.type === 'success'
                  ? 'var(--positive)'
                  : toast.type === 'error'
                    ? 'var(--negative)'
                    : 'var(--warning)',
              color:
                toast.type === 'success'
                  ? 'var(--positive)'
                  : toast.type === 'error'
                    ? 'var(--negative)'
                    : 'var(--warning)',
            }}
          >
            {toast.message}
          </div>
        ))}
      </div>

      {/* Confirmation Dialog */}
      {confirmState?.open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="panel-card w-full max-w-md p-6 shadow-2xl">
            <h3 className="text-base font-bold text-[var(--text-main)]">
              {confirmState.title}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
              {confirmState.message}
            </p>
            <div className="mt-5 flex justify-end gap-2 text-xs">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmState(null)}
                className="rounded-lg border border-[var(--border-subtle)] px-4 py-2 font-medium text-[var(--text-muted)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmState.onConfirm();
                    setConfirmState(null);
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className="rounded-md px-4 py-2 font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: confirmState.destructive ? 'var(--danger)' : 'var(--primary)',
                  color: confirmState.destructive ? '#FFFFFF' : 'var(--primary-text)',
                }}
              >
                {confirmBusy ? 'Processing...' : confirmState.confirmLabel ?? 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AdminContext.Provider>
  );
}

export function useAdmin() {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error('useAdmin must be used inside AdminProvider');
  return ctx;
}
