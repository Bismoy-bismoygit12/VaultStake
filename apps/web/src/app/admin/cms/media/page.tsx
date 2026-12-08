'use client';

import React, { useEffect, useState } from 'react';
import { Copy, Search, Trash2, Upload } from 'lucide-react';
import { useAdmin } from '@/components/admin/AdminContext';
import { apiFetch } from '@/lib/api';
import { copyTextToClipboard } from '@/lib/clipboard';

interface MediaRow {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  storageProvider: string;
  description: string | null;
  createdAt: string;
}

export default function AdminCmsMediaPage() {
  const { notify, confirmAction } = useAdmin();
  const [items, setItems] = useState<MediaRow[]>([]);
  const [q, setQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [desc, setDesc] = useState('');
  const [uploading, setUploading] = useState(false);

  function loadMedia() {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (typeFilter) params.set('type', typeFilter);
    apiFetch<MediaRow[]>(`/admin/cms/v2/media?${params.toString()}`)
      .then(setItems)
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load media'));
  }

  useEffect(() => {
    loadMedia();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, typeFilter]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await apiFetch('/admin/cms/v2/media', {
          method: 'POST',
          body: JSON.stringify({
            fileName: file.name,
            mimeType: file.type,
            base64Data: String(reader.result ?? ''),
            description: desc.trim() || undefined,
          }),
        });
        setDesc('');
        notify('success', `Uploaded ${file.name}`);
        loadMedia();
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Upload failed');
      } finally {
        setUploading(false);
      }
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">CMS — Media Library</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Upload, preview, search, rename, and manage persistent media assets.
        </p>
      </div>

      {/* Upload Bar */}
      <div className="panel-card grid gap-3 p-4 text-xs sm:grid-cols-3">
        <input
          type="text"
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="Optional image description / alt text"
          className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 sm:col-span-2"
        />
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md bg-[var(--primary)] px-4 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]">
          <Upload className="h-4 w-4" />
          <span>{uploading ? 'Uploading...' : 'Upload Image (<= 2MB)'}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
            onChange={handleFileChange}
            className="hidden"
          />
        </label>
      </div>

      {/* Filter Bar */}
      <div className="panel-card flex flex-wrap gap-3 p-4 text-xs">
        <div className="relative min-w-[180px] flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search media filename..."
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-2 pl-9 pr-3"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
        >
          <option value="">All Image Types</option>
          <option value="image/png">PNG</option>
          <option value="image/jpeg">JPEG</option>
          <option value="image/webp">WEBP</option>
          <option value="image/svg+xml">SVG</option>
        </select>
      </div>

      {/* Media Grid */}
      {items.length === 0 ? (
        <div className="panel-card p-8 text-center text-xs text-[var(--text-muted)]">
          No media assets uploaded yet.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((m) => (
            <div key={m.id} className="panel-card min-w-0 flex flex-col justify-between p-3 text-xs">
              <div className="min-w-0">
                <div className="flex h-36 items-center justify-center overflow-hidden rounded-lg bg-[var(--bg-canvas)]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={m.url} alt={m.description ?? m.fileName} className="max-h-full object-contain" />
                </div>
                <p className="mt-2 truncate font-semibold">{m.fileName}</p>
                <p className="text-[10px] text-[var(--text-muted)]">
                  {(m.sizeBytes / 1024).toFixed(1)} KB • {m.mimeType} • {m.storageProvider}
                </p>
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-[var(--border-subtle)] pt-2">
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyTextToClipboard(m.url);
                    notify(ok ? 'success' : 'error', ok ? 'Copied media URL' : 'Clipboard copy is blocked in this browser context.');
                  }}
                  className="inline-flex items-center gap-1 text-[var(--brand)] hover:underline"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy URL</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    confirmAction({
                      title: 'Delete Media File',
                      message: `Delete '${m.fileName}'? Ensure no published pages reference it.`,
                      destructive: true,
                      onConfirm: async () => {
                        await apiFetch(`/admin/cms/v2/media/${m.id}`, { method: 'DELETE' });
                        notify('success', 'Media deleted.');
                        loadMedia();
                      },
                    })
                  }
                  className="text-[var(--negative)]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
