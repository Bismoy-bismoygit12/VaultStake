'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAdmin } from '@/components/admin/AdminContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface TicketRow {
  id: string;
  ticketNumber: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  updatedAt: string;
  user: { id: string; fullName: string; email: string };
  assignedAdmin: { fullName: string; email: string } | null;
  _count: { messages: number };
}

export default function AdminSupportPage() {
  const { notify } = useAdmin();
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const params = new URLSearchParams();
    if (statusFilter) params.set('status', statusFilter);
    if (priorityFilter) params.set('priority', priorityFilter);
    setLoading(true);
    apiFetch<TicketRow[]>(`/admin/ops/support?${params.toString()}`)
      .then(setTickets)
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load tickets'))
      .finally(() => setLoading(false));
  }, [statusFilter, priorityFilter, notify]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold sm:text-2xl">Support Center</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Manage user support tickets, assign administrators, and record internal notes.
        </p>
      </div>

      <div className="panel-card flex flex-wrap gap-3 p-4 text-xs">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
        >
          <option value="">All Statuses</option>
          <option value="OPEN">OPEN</option>
          <option value="IN_PROGRESS">IN_PROGRESS</option>
          <option value="WAITING_USER">WAITING_USER</option>
          <option value="RESOLVED">RESOLVED</option>
          <option value="CLOSED">CLOSED</option>
        </select>
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
        >
          <option value="">All Priorities</option>
          <option value="LOW">LOW</option>
          <option value="MEDIUM">MEDIUM</option>
          <option value="HIGH">HIGH</option>
          <option value="URGENT">URGENT</option>
        </select>
      </div>

      <div className="panel-card p-5 text-xs">
        {loading ? (
          <div className="h-32 animate-pulse" />
        ) : tickets.length === 0 ? (
          <p className="py-8 text-center text-[var(--text-muted)]">No support tickets found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-medium">Ticket</th>
                  <th className="py-2 pr-3 font-medium">User</th>
                  <th className="py-2 pr-3 font-medium">Priority</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Assignee</th>
                  <th className="py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {tickets.map((t) => (
                  <tr key={t.id}>
                    <td className="py-3 pr-3">
                      <p className="font-semibold">{t.subject}</p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {t.ticketNumber} • {t.category}
                      </p>
                    </td>
                    <td className="py-3 pr-3">
                      <p>{t.user.fullName}</p>
                      <p className="text-[11px] text-[var(--text-muted)]">{t.user.email}</p>
                    </td>
                    <td className="py-3 pr-3 font-semibold">{t.priority}</td>
                    <td className="py-3 pr-3">
                      <StatusBadge status={t.status} />
                    </td>
                    <td className="py-3 pr-3 text-[var(--text-muted)]">
                      {t.assignedAdmin?.fullName ?? 'Unassigned'}
                    </td>
                    <td className="py-3 text-right">
                      <Link
                        href={`/admin/support/${t.id}`}
                        className="font-semibold text-[var(--brand)] hover:underline"
                      >
                        Open ({t._count.messages})
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
