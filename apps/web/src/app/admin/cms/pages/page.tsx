'use client';

import React, { useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin/AdminContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface CmsPageRow {
  id: string;
  slug: string;
  titleEn: string;
  titleBn: string;
  bodyEn: string;
  bodyBn: string;
  metaTitle: string | null;
  metaDescription: string | null;
  featuredImageUrl: string | null;
  isLegal: boolean;
  version: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  publishedAt: string | null;
  updatedAt: string;
}

export default function AdminCmsPagesPage() {
  const { notify, confirmAction } = useAdmin();
  const [pages, setPages] = useState<CmsPageRow[]>([]);
  const [slug, setSlug] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [titleBn, setTitleBn] = useState('');
  const [bodyEn, setBodyEn] = useState('');
  const [bodyBn, setBodyBn] = useState('');
  const [metaTitle, setMetaTitle] = useState('');
  const [metaDescription, setMetaDescription] = useState('');
  const [featuredImageUrl, setFeaturedImageUrl] = useState('');
  const [status, setStatus] = useState<'DRAFT' | 'PUBLISHED'>('DRAFT');
  const [version, setVersion] = useState('1.0');

  function loadPages() {
    apiFetch<CmsPageRow[]>('/admin/cms/v2/pages?legal=false')
      .then((list) => {
        setPages(list);
        if (!slug && list[0]) selectPage(list[0]);
      })
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load pages'));
  }

  useEffect(() => {
    loadPages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectPage(p: CmsPageRow) {
    setSlug(p.slug);
    setTitleEn(p.titleEn);
    setTitleBn(p.titleBn);
    setBodyEn(p.bodyEn);
    setBodyBn(p.bodyBn);
    setMetaTitle(p.metaTitle ?? '');
    setMetaDescription(p.metaDescription ?? '');
    setFeaturedImageUrl(p.featuredImageUrl ?? '');
    setStatus(p.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT');
    setVersion(p.version);
  }

  function clearForNew() {
    setSlug('');
    setTitleEn('');
    setTitleBn('');
    setBodyEn('');
    setBodyBn('');
    setMetaTitle('');
    setMetaDescription('');
    setFeaturedImageUrl('');
    setStatus('DRAFT');
    setVersion('1.0');
  }

  async function savePage(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/admin/cms/v2/pages', {
        method: 'POST',
        body: JSON.stringify({
          slug: slug.trim().toLowerCase(),
          titleEn,
          titleBn: titleBn || titleEn,
          bodyEn,
          bodyBn: bodyBn || bodyEn,
          metaTitle: metaTitle || null,
          metaDescription: metaDescription || null,
          featuredImageUrl: featuredImageUrl || null,
          isLegal: false,
          version,
          status,
        }),
      });
      notify('success', `Page '${slug}' saved (${status}).`);
      loadPages();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save page');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">CMS — Website Pages</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Create, edit, publish/unpublish, and manage SEO metadata for website pages.
          </p>
        </div>
        <button
          type="button"
          onClick={clearForNew}
          className="rounded-md bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
        >
          + Create New Page
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="panel-card min-w-0 space-y-2 p-4 text-xs">
          <h2 className="mb-2 text-sm font-semibold">All Pages</h2>
          {pages.map((p) => (
            <div
              key={p.id}
              onClick={() => selectPage(p)}
              className={`cursor-pointer rounded-lg border p-3 ${
                slug === p.slug
                  ? 'border-[var(--brand)] bg-[var(--bg-panel-elevated)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 flex-1 break-words font-semibold">{p.titleEn}</span>
                <StatusBadge status={p.status} />
              </div>
              <p className="mt-1 truncate text-[10px] text-[var(--text-muted)]">
                /{p.slug} • Modified {new Date(p.updatedAt).toLocaleDateString()}
              </p>
            </div>
          ))}
        </div>

        <form onSubmit={(e) => void savePage(e)} className="panel-card min-w-0 space-y-4 p-4 sm:p-5 text-xs lg:col-span-2">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[var(--text-muted)]">URL Slug</label>
              <input
                type="text"
                required
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="e.g. institutional-staking"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--text-muted)]">Publication Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'PUBLISHED')}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              >
                <option value="DRAFT">DRAFT</option>
                <option value="PUBLISHED">PUBLISHED</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[var(--text-muted)]">Title (EN)</label>
              <input
                type="text"
                required
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--text-muted)]">Title (BN)</label>
              <input
                type="text"
                value={titleBn}
                onChange={(e) => setTitleBn(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--text-muted)]">Meta Title (SEO)</label>
              <input
                type="text"
                value={metaTitle}
                onChange={(e) => setMetaTitle(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--text-muted)]">Featured Image URL</label>
              <input
                type="text"
                value={featuredImageUrl}
                onChange={(e) => setFeaturedImageUrl(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[var(--text-muted)]">Meta Description</label>
            <input
              type="text"
              value={metaDescription}
              onChange={(e) => setMetaDescription(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
            />
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-[var(--text-muted)]">Content (EN)</label>
              <textarea
                rows={7}
                required
                value={bodyEn}
                onChange={(e) => setBodyEn(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--text-muted)]">Content (BN)</label>
              <textarea
                rows={7}
                value={bodyBn}
                onChange={(e) => setBodyBn(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
              />
            </div>
          </div>

          <div className="flex flex-wrap justify-between gap-2 pt-2">
            {slug ? (
              <button
                type="button"
                onClick={() =>
                  confirmAction({
                    title: `Delete Page /${slug}`,
                    message: 'Are you sure you want to permanently delete this CMS page?',
                    destructive: true,
                    onConfirm: async () => {
                      await apiFetch(`/admin/cms/v2/pages/${slug}`, { method: 'DELETE' });
                      notify('success', 'Page deleted.');
                      clearForNew();
                      loadPages();
                    },
                  })
                }
                className="rounded-lg border border-[var(--negative)] px-4 py-2 font-semibold text-[var(--negative)]"
              >
                Delete Page
              </button>
            ) : (
              <span />
            )}
            <button
              type="submit"
              className="rounded-md bg-[var(--success)] px-5 py-2 font-semibold text-[var(--primary-text)]"
            >
              Save & {status === 'PUBLISHED' ? 'Publish' : 'Save Draft'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
