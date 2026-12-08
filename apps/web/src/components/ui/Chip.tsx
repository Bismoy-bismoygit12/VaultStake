'use client';

import React from 'react';

export function Chip({
  children,
  active = false,
  onClick,
  className = '',
  title,
}: {
  children: React.ReactNode;
  active?: boolean;
  onClick?: () => void;
  className?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`inline-flex min-h-[40px] sm:min-h-[28px] items-center justify-center whitespace-nowrap rounded px-1.5 sm:px-2.5 py-1 text-xs font-medium tabular-nums transition border ${
        active
          ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--primary)]'
          : 'border-transparent bg-[var(--chip)] text-[var(--text-muted)] hover:border-[var(--border)] hover:text-[var(--text)]'
      } ${className}`}
    >
      {children}
    </button>
  );
}
