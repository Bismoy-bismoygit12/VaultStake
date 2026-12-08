'use client';

import React, { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';

export function SearchInput({
  value,
  onChange,
  onDebouncedChange,
  debounceMs = 200,
  placeholder = 'Search coin',
  className = '',
}: {
  value: string;
  onChange: (next: string) => void;
  onDebouncedChange?: (debounced: string) => void;
  debounceMs?: number;
  placeholder?: string;
  className?: string;
}) {
  const [local, setLocal] = useState(value);

  useEffect(() => {
    setLocal(value);
  }, [value]);

  useEffect(() => {
    if (!onDebouncedChange) return;
    const handle = setTimeout(() => onDebouncedChange(local), debounceMs);
    return () => clearTimeout(handle);
  }, [local, debounceMs, onDebouncedChange]);

  return (
    <div className={`relative w-full ${className}`}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
      <input
        type="text"
        value={local}
        onChange={(e) => {
          setLocal(e.target.value);
          onChange(e.target.value);
        }}
        placeholder={placeholder}
        className="min-h-[44px] sm:min-h-[38px] w-full rounded-md border border-[var(--border)] bg-[var(--bg)] py-2 pl-9 pr-8 text-base sm:text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--primary)] focus:outline-none"
      />
      {local ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setLocal('');
            onChange('');
            onDebouncedChange?.('');
          }}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}
