'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { RotateCcw, ShieldAlert } from 'lucide-react';

export default function AdminErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Admin panel runtime error:', error?.digest ?? error?.message);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[55dvh] w-full max-w-lg flex-col items-center justify-center px-4 py-12 text-center">
      <div className="w-full rounded-2xl border border-[var(--border)] bg-[var(--panel)] p-6 shadow-lg sm:p-8">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--danger)]/15 text-[var(--danger)]">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-lg font-bold text-[var(--text)]">
          Admin Console View Error
        </h1>
        <p className="mt-2 break-words text-xs leading-relaxed text-[var(--text-muted)]">
          This admin module encountered a temporary rendering error.
          {error?.digest ? ` Reference ID: ${error.digest}` : ''}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-text)] transition hover:opacity-90"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Retry Module</span>
          </button>
          <Link
            href="/admin"
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-xs font-medium text-[var(--text)] transition hover:border-[var(--primary)]"
          >
            <span>Admin Overview</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
