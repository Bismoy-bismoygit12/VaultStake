'use client';

import React from 'react';
import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export function EmptyState({
  title,
  description,
  icon = 'empty',
  actionLabel,
  onAction,
}: {
  title: string;
  description?: string;
  icon?: 'empty' | 'error';
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div
        className={`mb-3 flex h-12 w-12 items-center justify-center rounded-full border ${
          icon === 'error'
            ? 'border-[#F6465D]/30 bg-[#F6465D]/10 text-[var(--danger)]'
            : 'border-[var(--border)] bg-[var(--chip)] text-[var(--text-muted)]'
        }`}
      >
        {icon === 'error' ? (
          <AlertCircle className="h-5 w-5" />
        ) : (
          <Inbox className="h-5 w-5" />
        )}
      </div>
      <p className="text-sm font-semibold text-[var(--text)]">{title}</p>
      {description ? (
        <p className="mt-1 max-w-md text-xs text-[var(--text-muted)]">{description}</p>
      ) : null}
      {actionLabel && onAction ? (
        <div className="mt-4">
          <Button variant={icon === 'error' ? 'secondary' : 'primary'} size="sm" onClick={onAction}>
            {icon === 'error' ? <RefreshCw className="h-3.5 w-3.5" /> : null}
            <span>{actionLabel}</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
