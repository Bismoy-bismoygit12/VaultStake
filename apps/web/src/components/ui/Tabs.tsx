'use client';

import React from 'react';

export interface TabItem<K extends string> {
  key: K;
  label: string;
  count?: number;
}

export function Tabs<K extends string>({
  items,
  active,
  onChange,
  className = '',
}: {
  items: Array<TabItem<K>>;
  active: K;
  onChange: (key: K) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={`no-scrollbar flex max-w-full items-center gap-4 overflow-x-auto border-b border-[var(--border)] sm:gap-6 ${className}`}
    >
      {items.map((item) => {
        const isActive = item.key === active;
        return (
          <button
            key={item.key}
            role="tab"
            type="button"
            aria-selected={isActive}
            onClick={() => onChange(item.key)}
            className={`relative min-h-[44px] shrink-0 whitespace-nowrap pb-3 pt-2 text-sm font-semibold transition ${
              isActive ? 'text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <span>{item.label}</span>
              {typeof item.count === 'number' ? (
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] tabular-nums ${
                    isActive
                      ? 'bg-[var(--primary)]/15 text-[var(--primary)]'
                      : 'bg-[var(--chip)] text-[var(--text-muted)]'
                  }`}
                >
                  {item.count}
                </span>
              ) : null}
            </span>
            {isActive ? (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-[var(--primary)]" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
