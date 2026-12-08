'use client';

import React, { useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin/AdminContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface LegalRevision {
  id: string;
  version: string;
  titleEn: string;
  createdAt: string;
}

interface LegalPageRow {
  id: string;
  slug: string;
  titleEn: string;
  titleBn: string;
  bodyEn: string;
  bodyBn: string;
  version: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  revisions: LegalRevision[];
}

export default function AdminCmsLegalPage() {
  const { notify } = useAdmin();
  const [pages, setPages] = useState<LegalPageRow[]>([]);
  const [selected, setSelected] = useState<LegalPageRow | null>(null);
  const [titleEn, setTitleEn] = useState('');
  const [titleBn, setTitleBn] = useState('');
  const [bodyEn, setBodyEn] = useState('');
  const [bodyBn, setBodyBn] = useState('');
  const [version, setVersion] = useState('1.1');
  const [status, setStatus] = useState<'DRAFT' | 'PUBLISHED'>('PUBLISHED');

  function loadLegal() {
    apiFetch<LegalPageRow[]>('/admin/cms/v2/pages?legal=true')
      .then((list) => {
        setPages(list);
        const first = (selected ? list.find((p) => p.slug === selected.slug) : null) ?? list[0];
        if (first) selectRow(first);
      })
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load legal pages'));
  }

  useEffect(() => {
    loadLegal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectRow(p: LegalPageRow) {
    setSelected(p);
    setTitleEn(p.titleEn);
    setTitleBn(p.titleBn);
    setBodyEn(p.bodyEn);
    setBodyBn(p.bodyBn);
    setVersion(p.version);
    setStatus(p.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT');
  }

  async function saveLegal(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    try {
      await apiFetch('/admin/cms/v2/pages', {
        method: 'POST',
        body: JSON.stringify({
          slug: selected.slug,
          titleEn,
          titleBn,
          bodyEn,
          bodyBn,
          isLegal: true,
          version,
          status,
        }),
      });
      notify('success', `Saved ${selected.slug} revision ${version}.`);
      loadLegal();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save legal page');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">CMS — Legal & Policy Pages</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Manage Terms of Service, Privacy Policy, Cookie Policy, Risk Disclosure, and Disclaimer with revision history.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="panel-card min-w-0 space-y-2 p-4 text-xs">
          {pages.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => selectRow(p)}
              className={`flex w-full items-center justify-between gap-2 rounded-lg border p-3 text-left ${
                selected?.slug === p.slug
                  ? 'border-[var(--brand)] bg-[var(--bg-panel-elevated)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]'
              }`}
            >
              <div className="min-w-0">
                <p className="truncate font-semibold">{p.titleEn}</p>
                <p className="truncate text-[10px] text-[var(--text-muted)]">
                  /{p.slug} • v{p.version}
                </p>
              </div>
              <StatusBadge status={p.status} />
            </button>
          ))}
        </div>

        {selected ? (
          <form onSubmit={(e) => void saveLegal(e)} className="panel-card min-w-0 space-y-4 p-4 sm:p-5 text-xs lg:col-span-2">
            <div className="grid gap-3 sm:grid-cols-3">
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
                required
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="Version (e.g. 1.1)"
                className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              />
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'PUBLISHED')}
                className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              >
                <option value="DRAFT">DRAFT</option>
                <option value="PUBLISHED">PUBLISHED</option>
              </select>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <textarea
                rows={7}
                required
                value={bodyEn}
                onChange={(e) => setBodyEn(e.target.value)}
                className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
              />
              <textarea
                rows={7}
                value={bodyBn}
                onChange={(e) => setBodyBn(e.target.value)}
                className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
              />
            </div>
            <button
              type="submit"
              className="rounded-md bg-[var(--success)] px-5 py-2 font-semibold text-[var(--primary-text)]"
            >
              Save New Revision
            </button>

            <div className="border-t border-[var(--border-subtle)] pt-3">
              <p className="mb-2 font-semibold">Revision History</p>
              {selected.revisions.length === 0 ? (
                <p className="text-[var(--text-muted)]">Initial seeded version.</p>
              ) : (
                <div className="space-y-1.5">
                  {selected.revisions.map((r) => (
                    <div key={r.id} className="text-[11px] text-[var(--text-muted)]">
                      • v{r.version} — {r.titleEn} ({new Date(r.createdAt).toLocaleString()})
                    </div>
                  ))}
                </div>
              )}
            </div>
          </form>
        ) : null}
      </div>
    </div>
  );
}
