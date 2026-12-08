'use client';

import React, { useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin/AdminContext';
import { apiFetch } from '@/lib/api';

interface NavItem {
  id: string;
  location: 'HEADER' | 'FOOTER';
  label: string;
  href: string;
  sortOrder: number;
  isVisible: boolean;
}

export default function AdminCmsNavigationPage() {
  const { notify } = useAdmin();
  const [items, setItems] = useState<NavItem[]>([]);
  const [location, setLocation] = useState<'HEADER' | 'FOOTER'>('HEADER');
  const [label, setLabel] = useState('');
  const [href, setHref] = useState('');
  const [sortOrder, setSortOrder] = useState(1);

  function loadNav() {
    apiFetch<NavItem[]>('/admin/cms/v2/navigation')
      .then(setItems)
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load navigation'));
  }

  useEffect(() => {
    loadNav();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/admin/cms/v2/navigation', {
        method: 'POST',
        body: JSON.stringify({ location, label, href, sortOrder: Number(sortOrder), isVisible: true }),
      });
      setLabel('');
      setHref('');
      notify('success', 'Navigation link added.');
      loadNav();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to add link');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">CMS — Navigation Management</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Manage header and footer navigation links, display order, and visibility.
        </p>
      </div>

      <form onSubmit={(e) => void addItem(e)} className="panel-card grid gap-3 p-4 text-xs sm:grid-cols-2 lg:grid-cols-5">
        <select
          value={location}
          onChange={(e) => setLocation(e.target.value as 'HEADER' | 'FOOTER')}
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
        >
          <option value="HEADER">HEADER</option>
          <option value="FOOTER">FOOTER</option>
        </select>
        <input
          type="text"
          required
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Label (e.g. Staking Guide)"
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
        />
        <input
          type="text"
          required
          value={href}
          onChange={(e) => setHref(e.target.value)}
          placeholder="/how-staking-works"
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
        />
        <input
          type="number"
          value={sortOrder}
          onChange={(e) => setSortOrder(Number(e.target.value))}
          placeholder="Order"
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
        />
        <button
          type="submit"
          className="w-full rounded-md bg-[var(--primary)] px-4 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)] sm:col-span-2 lg:col-span-1"
        >
          Add Link
        </button>
      </form>

      <div className="grid gap-6 md:grid-cols-2">
        {(['HEADER', 'FOOTER'] as const).map((loc) => (
          <section key={loc} className="panel-card min-w-0 space-y-2.5 p-4 sm:p-5 text-xs">
            <h2 className="text-sm font-semibold">{loc} Navigation</h2>
            {items
              .filter((i) => i.location === loc)
              .map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-semibold">
                      #{item.sortOrder} {item.label}
                    </p>
                    <p className="break-all text-[11px] text-[var(--text-muted)]">{item.href}</p>
                  </div>
                  <div className="flex flex-wrap shrink-0 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void apiFetch(`/admin/cms/v2/navigation/${item.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ isVisible: !item.isVisible }),
                        }).then(loadNav)
                      }
                      className={`rounded px-2.5 py-1 font-medium ${
                        item.isVisible
                          ? 'bg-[#0ECB81]/15 text-[var(--success)]'
                          : 'bg-[var(--chip)] text-[var(--text-muted)]'
                      }`}
                    >
                      {item.isVisible ? 'Visible' : 'Hidden'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void apiFetch(`/admin/cms/v2/navigation/${item.id}`, {
                          method: 'DELETE',
                        }).then(loadNav)
                      }
                      className="text-[var(--negative)] hover:underline"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
          </section>
        ))}
      </div>
    </div>
  );
}
