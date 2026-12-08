'use client';

import React, { useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin/AdminContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface AnnouncementRow {
  id: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  titleEn: string;
  titleBn: string;
  bodyEn: string;
  bodyBn: string;
  isVisible: boolean;
  scheduledAt: string | null;
  status: string;
}

export default function AdminCmsAnnouncementsPage() {
  const { notify } = useAdmin();
  const [items, setItems] = useState<AnnouncementRow[]>([]);
  const [severity, setSeverity] = useState<'INFO' | 'WARNING' | 'CRITICAL'>('INFO');
  const [titleEn, setTitleEn] = useState('');
  const [titleBn, setTitleBn] = useState('');
  const [bodyEn, setBodyEn] = useState('');
  const [bodyBn, setBodyBn] = useState('');

  function loadData() {
    apiFetch<{ announcements: AnnouncementRow[] }>('/admin/ops/notifications')
      .then((res) => setItems(res.announcements))
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load announcements'));
  }

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createItem(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/admin/cms/announcements', {
        method: 'POST',
        body: JSON.stringify({
          severity,
          titleEn,
          titleBn: titleBn || titleEn,
          bodyEn,
          bodyBn: bodyBn || bodyEn,
          status: 'PUBLISHED',
        }),
      });
      setTitleEn('');
      setTitleBn('');
      setBodyEn('');
      setBodyBn('');
      notify('success', 'Announcement published.');
      loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create announcement');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">CMS — Announcements</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Create, toggle visibility, and manage platform-wide announcements.
        </p>
      </div>

      <form onSubmit={(e) => void createItem(e)} className="panel-card space-y-3 p-4 sm:p-5 text-xs">
        <div className="grid gap-3 sm:grid-cols-3">
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value as 'INFO' | 'WARNING' | 'CRITICAL')}
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          >
            <option value="INFO">INFO</option>
            <option value="WARNING">WARNING</option>
            <option value="CRITICAL">CRITICAL</option>
          </select>
          <input
            type="text"
            required
            value={titleEn}
            onChange={(e) => setTitleEn(e.target.value)}
            placeholder="Title (EN)"
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
          <input
            type="text"
            value={titleBn}
            onChange={(e) => setTitleBn(e.target.value)}
            placeholder="Title (BN)"
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <textarea
            rows={2}
            required
            value={bodyEn}
            onChange={(e) => setBodyEn(e.target.value)}
            placeholder="Announcement message (EN)"
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
          />
          <textarea
            rows={2}
            value={bodyBn}
            onChange={(e) => setBodyBn(e.target.value)}
            placeholder="Announcement message (BN)"
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
          />
        </div>
        <button
          type="submit"
          className="rounded-md bg-[var(--primary)] px-4 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
        >
          Publish Announcement
        </button>
      </form>

      <div className="panel-card space-y-2.5 p-5 text-xs">
        {items.length === 0 ? (
          <p className="text-[var(--text-muted)]">No announcements created yet.</p>
        ) : (
          items.map((a) => (
            <div
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="break-words font-semibold">
                  [{a.severity}] {a.titleEn}
                </p>
                <p className="break-words text-[11px] text-[var(--text-muted)]">{a.bodyEn}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={a.isVisible ? 'ACTIVE' : 'PENDING'} />
                <button
                  type="button"
                  onClick={() =>
                    void apiFetch(`/admin/ops/notifications/announcements/${a.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ isVisible: !a.isVisible }),
                    }).then(loadData)
                  }
                  className="rounded border border-[var(--border-subtle)] px-2.5 py-1"
                >
                  {a.isVisible ? 'Hide' : 'Show'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void apiFetch(`/admin/ops/notifications/announcements/${a.id}`, {
                      method: 'DELETE',
                    }).then(loadData)
                  }
                  className="text-[var(--negative)] hover:underline"
                >
                  Delete
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
