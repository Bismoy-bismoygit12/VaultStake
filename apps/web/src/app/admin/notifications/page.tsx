'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAdmin } from '@/components/admin/AdminContext';
import { apiFetch } from '@/lib/api';

interface NotifOverview {
  announcements: Array<{
    id: string;
    severity: string;
    titleEn: string;
    isVisible: boolean;
    scheduledAt: string | null;
    createdAt: string;
  }>;
  recentUserNotifications: Array<{
    id: string;
    category: string;
    titleEn: string;
    isRead: boolean;
    createdAt: string;
    user: { email: string; fullName: string };
  }>;
}

export default function AdminNotificationsPage() {
  const { notify } = useAdmin();
  const [data, setData] = useState<NotifOverview | null>(null);

  useEffect(() => {
    apiFetch<NotifOverview>('/admin/ops/notifications')
      .then(setData)
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load notifications'));
  }, [notify]);

  if (!data) return <div className="panel-card h-48 animate-pulse" />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold sm:text-2xl">Notification Management</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Monitor dispatched user notifications and manage platform announcements.
          </p>
        </div>
        <Link
          href="/admin/cms/announcements"
          className="rounded-md bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
        >
          Manage Announcements →
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel-card min-w-0 space-y-2.5 p-4 sm:p-5 text-xs">
          <h2 className="text-sm font-semibold">Active Announcements</h2>
          {data.announcements.length === 0 ? (
            <p className="text-[var(--text-muted)]">No announcements yet.</p>
          ) : (
            data.announcements.map((a) => (
              <div
                key={a.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
              >
                <p className="break-words font-semibold">
                  [{a.severity}] {a.titleEn}
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Visible: {a.isVisible ? 'Yes' : 'Hidden'} •{' '}
                  {new Date(a.createdAt).toLocaleString()}
                </p>
              </div>
            ))
          )}
        </section>

        <section className="panel-card min-w-0 space-y-2.5 p-4 sm:p-5 text-xs">
          <h2 className="text-sm font-semibold">Recent User Notifications</h2>
          {data.recentUserNotifications.length === 0 ? (
            <p className="text-[var(--text-muted)]">No user notifications dispatched yet.</p>
          ) : (
            data.recentUserNotifications.map((n) => (
              <div
                key={n.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 break-words font-semibold">{n.titleEn}</span>
                  <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                    {n.isRead ? 'Read' : 'Unread'}
                  </span>
                </div>
                <p className="break-all text-[11px] text-[var(--text-muted)]">
                  {n.user.email} • {n.category} • {new Date(n.createdAt).toLocaleString()}
                </p>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
