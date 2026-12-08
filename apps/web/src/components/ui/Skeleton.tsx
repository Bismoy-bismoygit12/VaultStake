'use client';

import React from 'react';

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="divide-y divide-[var(--border)]">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-4 px-4 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="h-8 w-8 shrink-0 animate-pulse rounded-full bg-[var(--chip)]" />
            <div className="min-w-0 space-y-1.5">
              <div className="h-3.5 w-16 animate-pulse rounded bg-[var(--chip)]" />
              <div className="h-3 w-24 animate-pulse rounded bg-[var(--chip)]" />
            </div>
          </div>
          <div className="hidden h-4 w-16 shrink-0 animate-pulse rounded bg-[var(--chip)] sm:block" />
          <div className="hidden h-6 w-28 shrink-0 animate-pulse rounded bg-[var(--chip)] md:block" />
          <div className="h-9 w-24 shrink-0 animate-pulse rounded-md bg-[var(--chip)]" />
        </div>
      ))}
    </div>
  );
}

export function CardSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="h-24 animate-pulse rounded-xl border border-[var(--border)] bg-[var(--panel)]"
        />
      ))}
    </div>
  );
}
