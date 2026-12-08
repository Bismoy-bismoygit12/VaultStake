'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { apiFetch } from '@/lib/api';

export function TermsModal({
  open,
  onAccepted,
  onClose,
}: {
  open: boolean;
  onAccepted: () => void;
  onClose: () => void;
}) {
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAccept() {
    if (!checked) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiFetch('/account/terms-acceptance', {
        method: 'POST',
        body: JSON.stringify({
          termsVersion: '1.0',
          riskVersion: '1.0',
          accepted: true,
        }),
      });
      onAccepted();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save terms acceptance.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      headerSlot={
        <div className="flex min-w-0 items-center gap-2.5">
          <ShieldCheck className="h-5 w-5 shrink-0 text-[var(--primary)]" />
          <h2 className="break-words text-base font-bold text-[var(--text)]">
            Staking Terms & Risk Disclosure
          </h2>
        </div>
      }
    >
      <p className="text-sm leading-relaxed text-[var(--text-muted)]">
        Before your first staking operation, please review and accept our{' '}
        <Link href="/staking-terms" className="text-[var(--primary)] underline" target="_blank">
          Staking Terms
        </Link>{' '}
        and{' '}
        <Link href="/risk-disclosure" className="text-[var(--primary)] underline" target="_blank">
          Risk Disclosure
        </Link>
        .
      </p>

      <ul className="mt-4 space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3.5 text-xs text-[var(--text)]">
        <li>• Estimated APY rates are variable and never guaranteed.</li>
        <li>• Slashing penalties and market price volatility can affect staked value.</li>
        <li>• Unbonding periods restrict liquidity and pause reward accrual.</li>
        <li>• Your exchange account remains the custodial source of truth.</li>
      </ul>

      <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-xs text-[var(--text)]">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]"
        />
        <span>
          I accept the Staking Terms (v1.0) and Risk Disclosure (v1.0) and consent to an auditable
          acceptance record.
        </span>
      </label>

      {error ? <p className="mt-2 text-xs text-[var(--danger)]">{error}</p> : null}

      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={!checked || submitting}
          onClick={() => void handleAccept()}
        >
          {submitting ? 'Saving...' : 'Accept & Continue'}
        </Button>
      </div>
    </Modal>
  );
}
