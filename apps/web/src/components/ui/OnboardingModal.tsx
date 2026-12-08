'use client';

import React, { useState } from 'react';
import { Clock, Coins, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { apiFetch } from '@/lib/api';

const SLIDES = [
  {
    icon: Coins,
    title: '1. What Staking Is',
    body: 'Staking puts your eligible exchange cryptocurrencies to work securing Proof-of-Stake networks. You earn protocol rewards automatically without managing private keys.',
  },
  {
    icon: Clock,
    title: '2. How Rewards & Unbonding Work',
    body: 'Rewards accrue according to each network’s schedule and are credited automatically. When you unstake, funds wait for the network’s unbonding period before returning to your exchange wallet.',
  },
  {
    icon: ShieldAlert,
    title: '3. Key Staking Risks',
    body: 'Staked assets remain exposed to token price changes, validator slashing penalties, and unbonding cooldown delays. Estimated APYs are variable and never guaranteed.',
  },
];

export function OnboardingModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  const current = SLIDES[step]!;
  const Icon = current.icon;

  async function finish() {
    await apiFetch('/account/onboarding/complete', { method: 'POST' }).catch(() => undefined);
    setStep(0);
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={() => void finish()}
      maxWidthClass="md:max-w-md"
      headerSlot={
        <div className="flex items-center gap-2">
          <span className="rounded bg-[var(--primary)]/15 px-2 py-0.5 text-xs font-semibold text-[var(--primary)]">
            Quick Guide ({step + 1} / {SLIDES.length})
          </span>
        </div>
      }
    >
      <div className="mb-4 inline-flex rounded-xl border border-[var(--primary)]/25 bg-[var(--primary)]/10 p-3 text-[var(--primary)]">
        <Icon className="h-6 w-6" />
      </div>

      <h2 className="text-lg font-semibold text-[var(--text)]">{current.title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">{current.body}</p>

      <div className="mt-6 flex items-center justify-between">
        <Button
          variant="secondary"
          size="sm"
          disabled={step === 0}
          onClick={() => setStep((s) => Math.max(0, s - 1))}
        >
          Back
        </Button>
        {step < SLIDES.length - 1 ? (
          <Button variant="primary" size="sm" onClick={() => setStep((s) => s + 1)}>
            Next
          </Button>
        ) : (
          <Button variant="primary" size="sm" onClick={() => void finish()}>
            Got it
          </Button>
        )}
      </div>
    </Modal>
  );
}
