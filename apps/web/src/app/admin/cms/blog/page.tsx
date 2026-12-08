'use client';

import React, { useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin/AdminContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface BlogRow {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  category: string;
  featuredImageUrl: string | null;
  authorName: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  scheduledAt: string | null;
  publishedAt: string | null;
}

export default function AdminCmsBlogPage() {
  const { notify } = useAdmin();
  const [posts, setPosts] = useState<BlogRow[]>([]);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [editId, setEditId] = useState<string | undefined>(undefined);
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState('Updates');
  const [authorName, setAuthorName] = useState('MyloraStake Team');
  const [featuredImageUrl, setFeaturedImageUrl] = useState('');
  const [status, setStatus] = useState<'DRAFT' | 'PUBLISHED'>('DRAFT');
  const [scheduledAt, setScheduledAt] = useState('');

  function loadPosts() {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (statusFilter) params.set('status', statusFilter);
    apiFetch<BlogRow[]>(`/admin/cms/v2/blog?${params.toString()}`)
      .then(setPosts)
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load blog posts'));
  }

  useEffect(() => {
    loadPosts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, statusFilter]);

  function resetForm() {
    setEditId(undefined);
    setSlug('');
    setTitle('');
    setExcerpt('');
    setContent('');
    setCategory('Updates');
    setAuthorName('MyloraStake Team');
    setFeaturedImageUrl('');
    setStatus('DRAFT');
    setScheduledAt('');
  }

  async function savePost(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/admin/cms/v2/blog', {
        method: 'POST',
        body: JSON.stringify({
          ...(editId ? { id: editId } : {}),
          slug: slug.trim().toLowerCase(),
          title,
          excerpt,
          content,
          category,
          authorName,
          featuredImageUrl: featuredImageUrl || null,
          status,
          scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
        }),
      });
      notify('success', 'Article saved.');
      resetForm();
      loadPosts();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save article');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">CMS — Blog & Articles</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Create, schedule, categorize, and publish articles.
          </p>
        </div>
        <button
          type="button"
          onClick={resetForm}
          className="rounded-md bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
        >
          + New Article
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="panel-card min-w-0 space-y-3 p-4 text-xs">
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search title..."
              className="min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1.5"
            >
              <option value="">All</option>
              <option value="DRAFT">DRAFT</option>
              <option value="PUBLISHED">PUBLISHED</option>
            </select>
          </div>
          {posts.map((p) => (
            <div
              key={p.id}
              onClick={() => {
                setEditId(p.id);
                setSlug(p.slug);
                setTitle(p.title);
                setExcerpt(p.excerpt);
                setContent(p.content);
                setCategory(p.category);
                setAuthorName(p.authorName);
                setFeaturedImageUrl(p.featuredImageUrl ?? '');
                setStatus(p.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT');
                setScheduledAt(p.scheduledAt ? p.scheduledAt.slice(0, 16) : '');
              }}
              className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 hover:border-[var(--brand)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 flex-1 break-words font-semibold">{p.title}</span>
                <StatusBadge status={p.status} />
              </div>
              <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                {p.category} • {p.authorName}
              </p>
            </div>
          ))}
        </div>

        <form onSubmit={(e) => void savePost(e)} className="panel-card min-w-0 space-y-3 p-4 sm:p-5 text-xs lg:col-span-2">
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Article Title"
              className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
            />
            <input
              type="text"
              required
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="url-slug"
              className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
            />
            <input
              type="text"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Category"
              className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
            />
            <input
              type="text"
              required
              value={authorName}
              onChange={(e) => setAuthorName(e.target.value)}
              placeholder="Author"
              className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
            />
            <input
              type="text"
              value={featuredImageUrl}
              onChange={(e) => setFeaturedImageUrl(e.target.value)}
              placeholder="Featured Image URL"
              className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
            />
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
            />
          </div>
          <input
            type="text"
            required
            value={excerpt}
            onChange={(e) => setExcerpt(e.target.value)}
            placeholder="Short excerpt"
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
          <textarea
            rows={7}
            required
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Full article content..."
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'PUBLISHED')}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
            >
              <option value="DRAFT">DRAFT</option>
              <option value="PUBLISHED">PUBLISHED</option>
            </select>
            <div className="flex flex-wrap gap-2">
              {editId ? (
                <button
                  type="button"
                  onClick={() =>
                    void apiFetch(`/admin/cms/v2/blog/${editId}`, { method: 'DELETE' }).then(() => {
                      notify('success', 'Article deleted.');
                      resetForm();
                      loadPosts();
                    })
                  }
                  className="rounded-lg border border-[var(--negative)] px-4 py-2 font-semibold text-[var(--negative)]"
                >
                  Delete
                </button>
              ) : null}
              <button
                type="submit"
                className="rounded-md bg-[var(--success)] px-5 py-2 font-semibold text-[var(--primary-text)]"
              >
                Save Article
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
