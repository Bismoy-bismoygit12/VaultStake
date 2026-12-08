'use client';

import React from 'react';
import { POSITION_STATUS_EXPLANATIONS, PositionStatus } from '@staking/shared';
import { Badge, type BadgeTone } from './Badge';

const STATUS_TONE: Record<string, BadgeTone> = {
  ACTIVE: 'success',
  CONFIRMED: 'success',
  COMPLETED: 'muted',
  PENDING: 'warning',
  UNBONDING: 'warning',
  FAILED: 'danger',
  REQUIRES_RECONCILIATION: 'danger',
};

export function StatusBadge({
  status,
  showHint = false,
}: {
  status: string;
  showHint?: boolean;
}) {
  const tone = STATUS_TONE[status] ?? 'muted';
  const explanation =
    POSITION_STATUS_EXPLANATIONS[status as PositionStatus] ?? undefined;

  return (
    <Badge tone={tone} dot title={explanation}>
      <span>{status}</span>
      {showHint && explanation ? (
        <span className="sr-only"> — {explanation}</span>
      ) : null}
    </Badge>
  );
}
