'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ExternalLink, HelpCircle, MessageCircle, ShieldCheck, X } from 'lucide-react';
import { useApp } from '@/components/Providers';
import { EXCHANGE_NAME, EXCHANGE_URL } from '@/lib/api';

export function FloatingChatButton({ hasBottomNav = false }: { hasBottomNav?: boolean }) {
  const { account } = useApp();
  const [open, setOpen] = useState(false);

  const supportUrl =
    account?.exchangeLinks.supportUrl ??
    `${EXCHANGE_URL}/support/tickets/new?category=staking`;

  return (
    <div
      className={`fixed right-4 z-40 sm:right-6 ${
        hasBottomNav ? 'bottom-20 md:bottom-6' : 'bottom-5 md:bottom-6'
      }`}
      style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
    >
      {open ? (
        <div className="mb-3 w-72 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-10rem)] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4 text-xs shadow-2xl">
          <div className="mb-2.5 flex items-center justify-between border-b border-[var(--border)] pb-2">
            <div className="flex items-center gap-2 font-semibold text-[var(--text)]">
              <MessageCircle className="h-4 w-4 text-[var(--primary)]" />
              <span>Staking Support</span>
            </div>
            <button
              type="button"
              aria-label="Close support panel"
              onClick={() => setOpen(false)}
              className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="leading-relaxed text-[var(--text-muted)]">
            Need help with APY calculations, unbonding windows, or {EXCHANGE_NAME} 2FA verification?
          </p>
          <div className="mt-3 space-y-2">
            <Link
              href="/help"
              onClick={() => setOpen(false)}
              className="flex min-h-[40px] items-center justify-between rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-medium text-[var(--text)] hover:border-[var(--primary)]"
            >
              <span className="flex items-center gap-2">
                <HelpCircle className="h-4 w-4 text-[var(--primary)]" />
                Help Center & FAQs
              </span>
            </Link>
            <Link
              href="/transparency"
              onClick={() => setOpen(false)}
              className="flex min-h-[40px] items-center justify-between rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-medium text-[var(--text)] hover:border-[var(--primary)]"
            >
              <span className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[var(--success)]" />
                Validator Transparency
              </span>
            </Link>
            <a
              href={supportUrl}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-[40px] items-center justify-between rounded-md bg-[var(--primary)] px-3 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
            >
              <span>Open Support Ticket</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        aria-label="Open support chat"
        onClick={() => setOpen((v) => !v)}
        className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-text)] shadow-lg transition hover:bg-[var(--primary-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]"
      >
        {open ? <X className="h-6 w-6" /> : <MessageCircle className="h-6 w-6" />}
      </button>
    </div>
  );
}
