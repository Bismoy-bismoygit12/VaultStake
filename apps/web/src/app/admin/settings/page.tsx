'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAdmin } from '@/components/admin/AdminContext';
import { apiFetch } from '@/lib/api';

interface SiteSettingsPayload {
  siteName: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  contactEmail: string;
  socialLinksJson: Record<string, string>;
  footerInfo: string;
  maintenanceNotice: string | null;
  maintenanceEnabled: boolean;
  seoTitleDefault: string;
  seoDescriptionDefault: string;
}

export default function AdminGlobalSettingsPage() {
  const { notify } = useAdmin();
  const [form, setForm] = useState<SiteSettingsPayload | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiFetch<SiteSettingsPayload>('/admin/cms/v2/settings')
      .then((res) =>
        setForm(
          res ?? {
            siteName: 'MyloraStake',
            logoUrl: '',
            faviconUrl: '',
            contactEmail: 'support@mylorastake.com',
            socialLinksJson: { twitter: '', telegram: '', discord: '' },
            footerInfo: '',
            maintenanceNotice: '',
            maintenanceEnabled: false,
            seoTitleDefault: 'MyloraStake',
            seoDescriptionDefault: '',
          }
        )
      )
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load settings'));
  }, [notify]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      await apiFetch('/admin/cms/v2/settings', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      notify('success', 'Global website settings updated.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Only Super Admins can save settings');
    } finally {
      setSaving(false);
    }
  }

  if (!form) return <div className="panel-card h-64 animate-pulse" />;

  return (
    <form onSubmit={(e) => void save(e)} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">General Website Settings</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Configure branding, contact details, social links, maintenance notice, and SEO defaults.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/admin/settings/email"
            className="rounded-md border border-[var(--border)] bg-[var(--panel)] px-4 py-2 text-xs font-semibold text-[var(--primary)] hover:border-[var(--primary)]"
          >
            Email Gateway →
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-[var(--primary)] px-5 py-2 text-xs font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)] disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>

      <div className="panel-card grid gap-4 p-5 text-xs md:grid-cols-2">
        <div>
          <label className="mb-1 block text-[var(--text-muted)]">Website Name</label>
          <input
            type="text"
            required
            value={form.siteName}
            onChange={(e) => setForm({ ...form, siteName: e.target.value })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block text-[var(--text-muted)]">Contact Email</label>
          <input
            type="email"
            required
            value={form.contactEmail}
            onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block text-[var(--text-muted)]">Logo URL</label>
          <input
            type="text"
            value={form.logoUrl ?? ''}
            onChange={(e) => setForm({ ...form, logoUrl: e.target.value || null })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block text-[var(--text-muted)]">Favicon URL</label>
          <input
            type="text"
            value={form.faviconUrl ?? ''}
            onChange={(e) => setForm({ ...form, faviconUrl: e.target.value || null })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block text-[var(--text-muted)]">Default SEO Title</label>
          <input
            type="text"
            value={form.seoTitleDefault}
            onChange={(e) => setForm({ ...form, seoTitleDefault: e.target.value })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block text-[var(--text-muted)]">Default SEO Description</label>
          <input
            type="text"
            value={form.seoDescriptionDefault}
            onChange={(e) => setForm({ ...form, seoDescriptionDefault: e.target.value })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-[var(--text-muted)]">Footer Information</label>
          <input
            type="text"
            value={form.footerInfo}
            onChange={(e) => setForm({ ...form, footerInfo: e.target.value })}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <div className="md:col-span-2 space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <label className="flex items-center gap-2 font-semibold text-[var(--warning)]">
            <input
              type="checkbox"
              checked={form.maintenanceEnabled}
              onChange={(e) => setForm({ ...form, maintenanceEnabled: e.target.checked })}
            />
            <span>Enable Website Maintenance Notice</span>
          </label>
          <input
            type="text"
            value={form.maintenanceNotice ?? ''}
            onChange={(e) => setForm({ ...form, maintenanceNotice: e.target.value || null })}
            placeholder="Maintenance banner notice text..."
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
      </div>
    </form>
  );
}
