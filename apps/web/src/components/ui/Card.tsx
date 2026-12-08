'use client';

import React from 'react';

export function Card({
  children,
  className = '',
  hover = false,
}: {
  children: React.ReactNode;
  className?: string;
  hover?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border border-[var(--border)] bg-[var(--panel)] ${hover ? 'transition hover:border-[var(--primary)] hover:bg-[var(--panel-hover)]' : ''} ${className}`}
    >
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  valueTone = 'default',
  transparent = false,
  className = '',
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  valueTone?: 'default' | 'success' | 'primary' | 'danger';
  transparent?: boolean;
  className?: string;
}) {
  const toneClass =
    valueTone === 'success'
      ? 'text-[var(--success)]'
      : valueTone === 'primary'
        ? 'text-[var(--primary)]'
        : valueTone === 'danger'
          ? 'text-[var(--danger)]'
          : 'text-[var(--text)]';

  return (
    <div
      className={`min-w-0 rounded-xl border border-[var(--border)] px-3.5 py-3 sm:px-4 sm:py-3.5 ${
        transparent ? 'bg-[var(--panel)]/55 backdrop-blur-sm' : 'bg-[var(--panel)]'
      } ${className}`}
    >
      <p className="truncate text-xs font-medium text-[var(--text-muted)]">{label}</p>
      <div className={`mt-1 min-w-0 break-words text-base font-bold tabular-nums sm:text-xl ${toneClass}`}>{value}</div>
      {hint ? <p className="mt-0.5 break-words text-[11px] text-[var(--text-muted)]">{hint}</p> : null}
    </div>
  );
}
