'use client';

import React, { useEffect } from 'react';
import { X } from 'lucide-react';

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  headerSlot,
  children,
  maxWidthClass = 'md:max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  headerSlot?: React.ReactNode;
  children: React.ReactNode;
  maxWidthClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/75 p-0 md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[90dvh] w-full flex-col rounded-t-2xl border border-[var(--border)] bg-[var(--panel)] text-[var(--text)] md:rounded-xl ${maxWidthClass}`}
      >
        {/* Drag handle pill on mobile */}
        <div className="flex shrink-0 justify-center pt-2.5 md:hidden">
          <span className="h-1 w-10 rounded-full bg-[var(--border)]" />
        </div>

        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border)] px-4 py-3.5 sm:px-5 sm:py-4">
          {headerSlot ? (
            <div className="min-w-0 flex-1">{headerSlot}</div>
          ) : (
            <div className="min-w-0 flex-1">
              {title ? <h2 className="break-words text-base font-bold text-[var(--text)]">{title}</h2> : null}
              {subtitle ? (
                <p className="mt-0.5 break-words text-xs text-[var(--text-muted)]">{subtitle}</p>
              ) : null}
            </div>
          )}
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--panel-hover)] hover:text-[var(--text)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5">
          {children}
        </div>
      </div>
    </div>
  );
}
