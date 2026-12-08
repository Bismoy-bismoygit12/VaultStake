'use client';

import React, { useEffect, useRef, useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { useApp } from '@/components/Providers';

export type GlossaryKey =
  | 'apy'
  | 'apr'
  | 'unbonding'
  | 'slashing'
  | 'validator'
  | 'commission'
  | 'provider';

export function GlossaryTooltip({ term }: { term: GlossaryKey }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent | TouchEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
    };
  }, [open]);

  return (
    <span ref={rootRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') setOpen(true);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') setOpen(false);
        }}
        aria-label={`Explain ${term}`}
        className="ml-0.5 inline-flex items-center rounded p-1 text-[var(--text-muted)] hover:text-[var(--primary)] focus:outline-none"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open ? (
        <span
          role="tooltip"
          className="fixed inset-x-4 bottom-24 z-50 rounded-lg border border-[var(--border)] bg-[var(--panel-hover)] p-3 text-xs leading-relaxed text-[var(--text)] shadow-xl sm:absolute sm:inset-x-auto sm:bottom-full sm:left-1/2 sm:mb-2 sm:w-60 sm:-translate-x-1/2 sm:p-2.5"
        >
          {t.glossary[term]}
        </span>
      ) : null}
    </span>
  );
}
