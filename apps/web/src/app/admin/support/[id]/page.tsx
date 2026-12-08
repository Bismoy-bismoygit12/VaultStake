'use client';

import React, { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAdmin } from '@/components/admin/AdminContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface TicketDetail {
  id: string;
  ticketNumber: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  user: { id: string; fullName: string; email: string; countryCode: string };
  messages: Array<{
    id: string;
    senderType: string;
    isInternalNote: boolean;
    message: string;
    createdAt: string;
  }>;
}

export default function AdminSupportDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { notify } = useAdmin();
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [reply, setReply] = useState('');
  const [isInternal, setIsInternal] = useState(false);

  function loadTicket() {
    apiFetch<TicketDetail>(`/admin/ops/support/${id}`)
      .then(setTicket)
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Unable to load ticket'));
  }

  useEffect(() => {
    loadTicket();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!ticket) return <div className="panel-card h-48 animate-pulse" />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Link href="/admin/support" className="text-xs text-[var(--brand)] hover:underline">
            ← Back to Support Center
          </Link>
          <h1 className="mt-1 break-words text-xl font-bold">{ticket.subject}</h1>
          <p className="break-all text-xs text-[var(--text-muted)]">
            {ticket.ticketNumber} • {ticket.user.fullName} ({ticket.user.email})
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={ticket.priority}
            onChange={(e) =>
              void apiFetch(`/admin/ops/support/${id}`, {
                method: 'PATCH',
                body: JSON.stringify({ priority: e.target.value }),
              }).then(() => {
                notify('success', 'Priority updated.');
                loadTicket();
              })
            }
            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5"
          >
            <option value="LOW">LOW</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="HIGH">HIGH</option>
            <option value="URGENT">URGENT</option>
          </select>
          <select
            value={ticket.status}
            onChange={(e) =>
              void apiFetch(`/admin/ops/support/${id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status: e.target.value }),
              }).then(() => {
                notify('success', 'Status updated.');
                loadTicket();
              })
            }
            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5"
          >
            <option value="OPEN">OPEN</option>
            <option value="IN_PROGRESS">IN_PROGRESS</option>
            <option value="WAITING_USER">WAITING_USER</option>
            <option value="RESOLVED">RESOLVED</option>
            <option value="CLOSED">CLOSED</option>
          </select>
          <StatusBadge status={ticket.status} />
        </div>
      </div>

      <div className="panel-card space-y-3 p-5 text-xs">
        <h2 className="text-sm font-semibold">Response History & Internal Notes</h2>
        <div className="space-y-2.5">
          {ticket.messages.map((m) => (
            <div
              key={m.id}
              className={`rounded-lg border p-3 ${
                m.isInternalNote
                  ? 'border-[#F0B90B]/35 bg-[#F0B90B]/10'
                  : 'border-[var(--border)] bg-[var(--bg)]'
              }`}
            >
              <div className="flex flex-wrap justify-between gap-2 text-[11px]">
                <span className="font-semibold">
                  {m.senderType} {m.isInternalNote ? '(Internal Note)' : ''}
                </span>
                <span className="text-[var(--text-muted)]">
                  {new Date(m.createdAt).toLocaleString()}
                </span>
              </div>
              <p className="mt-1 break-words whitespace-pre-line">{m.message}</p>
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void apiFetch(`/admin/ops/support/${id}/messages`, {
              method: 'POST',
              body: JSON.stringify({ message: reply, isInternalNote: isInternal }),
            }).then(() => {
              setReply('');
              notify('success', isInternal ? 'Internal note added.' : 'Reply posted.');
              loadTicket();
            });
          }}
          className="space-y-3 border-t border-[var(--border-subtle)] pt-3"
        >
          <textarea
            rows={3}
            required
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder="Write a reply or internal note..."
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-[var(--warning)]">
              <input
                type="checkbox"
                checked={isInternal}
                onChange={(e) => setIsInternal(e.target.checked)}
                className="shrink-0"
              />
              <span>Save as internal admin note only</span>
            </label>
            <button
              type="submit"
              className="shrink-0 rounded-md bg-[var(--primary)] px-4 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
            >
              Send
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
