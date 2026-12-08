'use client';

import React from 'react';

export type BadgeTone = 'success' | 'warning' | 'danger' | 'muted' | 'primary';

const TONE_CLASS: Record<BadgeTone, string> = {
  success: 'bg-[#0ECB81]/15 text-[var(--success)] border-[#0ECB81]/30',
  warning: 'bg-[#F0B90B]/15 text-[var(--primary)] border-[#F0B90B]/30',
  primary: 'bg-[#F0B90B]/15 text-[var(--primary)] border-[#F0B90B]/30',
  danger: 'bg-[#F6465D]/15 text-[var(--danger)] border-[#F6465D]/30',
  muted: 'bg-[var(--chip)] text-[var(--text-muted)] border-[var(--border)]',
};

export function Badge({
  children,
  tone = 'muted',
  dot = false,
  title,
  className = '',
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  dot?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${TONE_CLASS[tone]} ${className}`}
    >
      {dot ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" /> : null}
      <span className="truncate">{children}</span>
    </span>
  );
}
