'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyTextToClipboard } from '@/lib/clipboard';

export function formatShortHash(val: string, start = 6, end = 4): string {
  if (val.length <= start + end + 3) return val;
  return `${val.slice(0, start)}…${val.slice(-end)}`;
}

export function CopyableText({
  value,
  short = true,
  className = '',
}: {
  value: string;
  short?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <span className={`inline-flex max-w-full min-w-0 items-center gap-1.5 font-mono text-xs ${className}`}>
      <span title={value} className="min-w-0 truncate">
        {short ? formatShortHash(value) : value}
      </span>
      <button
        type="button"
        aria-label="Copy to clipboard"
        onClick={async (e) => {
          e.stopPropagation();
          const ok = await copyTextToClipboard(value);
          if (!ok) return;
          setCopied(true);
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(() => setCopied(false), 1800);
        }}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--panel-hover)] hover:text-[var(--primary)]"
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-[var(--success)]" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
      </button>
    </span>
  );
}
