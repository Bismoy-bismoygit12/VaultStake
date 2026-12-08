'use client';

import React, { useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin/AdminContext';
import { apiFetch } from '@/lib/api';

interface HomepageConfig {
  heroTitle: string;
  heroDescription: string;
  heroImageUrl: string | null;
  ctaText: string;
  ctaLink: string;
  sectionsJson: Array<{ title: string; description: string }>;
  featuredJson: string[];
  statsJson: Array<{ label: string; value: string }>;
  footerText: string;
}

export default function AdminCmsHomepagePage() {
  const { notify } = useAdmin();
  const [cfg, setCfg] = useState<HomepageConfig | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiFetch<HomepageConfig>('/admin/cms/v2/homepage')
      .then((res) =>
        setCfg(
          res ?? {
            heroTitle: '',
            heroDescription: '',
            heroImageUrl: '',
            ctaText: 'Explore Staking',
            ctaLink: '/explore',
            sectionsJson: [],
            featuredJson: [],
            statsJson: [],
            footerText: '',
          }
        )
      )
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load homepage config'));
  }, [notify]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!cfg) return;
    setSaving(true);
    try {
      await apiFetch('/admin/cms/v2/homepage', {
        method: 'PUT',
        body: JSON.stringify(cfg),
      });
      notify('success', 'Homepage configuration saved.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save homepage config');
    } finally {
      setSaving(false);
    }
  }

  if (!cfg) return <div className="panel-card h-64 animate-pulse" />;

  return (
    <form onSubmit={(e) => void save(e)} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">CMS — Homepage Management</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Manage hero headline, CTAs, featured assets, homepage stats, and footer text.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="rounded-md bg-[var(--primary)] px-5 py-2 text-xs font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)] disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Homepage'}
        </button>
      </div>

      <div className="panel-card grid gap-4 p-5 text-xs md:grid-cols-2">
        <div className="md:col-span-2">
          <label className="mb-1 block font-medium text-[var(--text-muted)]">Hero Title</label>
          <input
            type="text"
            required
            value={cfg.heroTitle}
            onChange={(e) => setCfg({ ...cfg, heroTitle: e.target.value })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block font-medium text-[var(--text-muted)]">
            Hero Description
          </label>
          <textarea
            rows={3}
            required
            value={cfg.heroDescription}
            onChange={(e) => setCfg({ ...cfg, heroDescription: e.target.value })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-[var(--text-muted)]">Hero Image URL</label>
          <input
            type="text"
            value={cfg.heroImageUrl ?? ''}
            onChange={(e) => setCfg({ ...cfg, heroImageUrl: e.target.value || null })}
            placeholder="/media/hero.png"
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-[var(--text-muted)]">
            Featured Asset Tickers (comma-separated)
          </label>
          <input
            type="text"
            value={cfg.featuredJson.join(', ')}
            onChange={(e) =>
              setCfg({
                ...cfg,
                featuredJson: e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-[var(--text-muted)]">CTA Button Text</label>
          <input
            type="text"
            required
            value={cfg.ctaText}
            onChange={(e) => setCfg({ ...cfg, ctaText: e.target.value })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-[var(--text-muted)]">CTA Link</label>
          <input
            type="text"
            required
            value={cfg.ctaLink}
            onChange={(e) => setCfg({ ...cfg, ctaLink: e.target.value })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block font-medium text-[var(--text-muted)]">Footer Notice</label>
          <input
            type="text"
            required
            value={cfg.footerText}
            onChange={(e) => setCfg({ ...cfg, footerText: e.target.value })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
      </div>

      {/* Stats & Sections */}
      <div className="grid gap-6 md:grid-cols-2">
        <div className="panel-card min-w-0 space-y-3 p-4 sm:p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Homepage Statistics</h2>
            <button
              type="button"
              onClick={() =>
                setCfg({
                  ...cfg,
                  statsJson: [...cfg.statsJson, { label: 'Metric', value: '0' }],
                })
              }
              className="shrink-0 text-[var(--brand)] hover:underline"
            >
              + Add Stat
            </button>
          </div>
          {cfg.statsJson.map((s, idx) => (
            <div key={idx} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={s.label}
                onChange={(e) => {
                  const next = [...cfg.statsJson];
                  next[idx] = { ...s, label: e.target.value };
                  setCfg({ ...cfg, statsJson: next });
                }}
                placeholder="Label"
                className="min-w-[120px] flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5"
              />
              <input
                type="text"
                value={s.value}
                onChange={(e) => {
                  const next = [...cfg.statsJson];
                  next[idx] = { ...s, value: e.target.value };
                  setCfg({ ...cfg, statsJson: next });
                }}
                placeholder="Value"
                className="w-24 sm:w-28 shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5"
              />
              <button
                type="button"
                onClick={() =>
                  setCfg({
                    ...cfg,
                    statsJson: cfg.statsJson.filter((_, i) => i !== idx),
                  })
                }
                className="shrink-0 px-1 text-[var(--negative)]"
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <div className="panel-card min-w-0 space-y-3 p-4 sm:p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Homepage Feature Sections</h2>
            <button
              type="button"
              onClick={() =>
                setCfg({
                  ...cfg,
                  sectionsJson: [
                    ...cfg.sectionsJson,
                    { title: 'New Section', description: 'Description' },
                  ],
                })
              }
              className="shrink-0 text-[var(--brand)] hover:underline"
            >
              + Add Section
            </button>
          </div>
          {cfg.sectionsJson.map((sec, idx) => (
            <div
              key={idx}
              className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="text"
                  value={sec.title}
                  onChange={(e) => {
                    const next = [...cfg.sectionsJson];
                    next[idx] = { ...sec, title: e.target.value };
                    setCfg({ ...cfg, sectionsJson: next });
                  }}
                  className="min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5 font-semibold"
                />
                <button
                  type="button"
                  onClick={() =>
                    setCfg({
                      ...cfg,
                      sectionsJson: cfg.sectionsJson.filter((_, i) => i !== idx),
                    })
                  }
                  className="shrink-0 text-[var(--negative)]"
                >
                  Remove
                </button>
              </div>
              <textarea
                rows={2}
                value={sec.description}
                onChange={(e) => {
                  const next = [...cfg.sectionsJson];
                  next[idx] = { ...sec, description: e.target.value };
                  setCfg({ ...cfg, sectionsJson: next });
                }}
                className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2"
              />
            </div>
          ))}
        </div>
      </div>
    </form>
  );
}
