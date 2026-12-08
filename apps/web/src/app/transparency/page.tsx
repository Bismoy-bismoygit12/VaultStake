'use client';

import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { bpsToPercent } from '@staking/shared';
import { Badge } from '@/components/ui/Badge';
import { Card, StatCard } from '@/components/ui/Card';
import { DataTable, type ColumnDef } from '@/components/ui/DataTable';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';

interface ValidatorRow {
  id: string;
  name: string;
  network: string;
  provider: string;
  uptimePct: string;
  commissionBps: number;
  healthStatus: string;
}

interface TransparencyData {
  totalPlatformTvlUsd: string;
  providers: Array<{ id: string; name: string; custodyModel: string; custodyNotes: string }>;
  validators: ValidatorRow[];
  assetTotals: Array<{
    ticker: string;
    name: string;
    network: string;
    platformFeeBps: number;
    totalPlatformStakedCoin: string;
  }>;
  methodology: {
    rewards: string;
    custody: string;
  };
}

export default function TransparencyPage() {
  const [data, setData] = useState<TransparencyData | null>(null);

  useEffect(() => {
    apiFetch<TransparencyData>('/cms/transparency').then(setData);
  }, []);

  if (!data) {
    return (
      <Card>
        <TableSkeleton rows={5} />
      </Card>
    );
  }

  const validatorCols: Array<ColumnDef<ValidatorRow>> = [
    {
      key: 'name',
      header: 'Validator',
      render: (v) => <span className="font-semibold">{v.name}</span>,
    },
    {
      key: 'network',
      header: 'Network',
      render: (v) => <span>{v.network}</span>,
    },
    {
      key: 'provider',
      header: 'Provider',
      render: (v) => <span className="text-[var(--text-muted)]">{v.provider}</span>,
    },
    {
      key: 'uptime',
      header: 'Uptime',
      render: (v) => <span className="tabular-nums">{v.uptimePct}%</span>,
    },
    {
      key: 'commission',
      header: 'Commission',
      render: (v) => <span className="tabular-nums">{bpsToPercent(v.commissionBps)}%</span>,
    },
    {
      key: 'health',
      header: 'Health',
      align: 'right',
      render: (v) => (
        <Badge tone={v.healthStatus === 'HEALTHY' ? 'success' : 'warning'}>
          {v.healthStatus}
        </Badge>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <Card className="p-4 sm:p-6">
        <div className="flex items-center gap-2 text-[var(--success)]">
          <ShieldCheck className="h-5 w-5" />
          <span className="text-xs font-semibold uppercase tracking-wider">
            Live Platform Transparency
          </span>
        </div>
        <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
          Custody, Validators & Fee Methodology
        </h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          All metrics below are computed directly from active database positions and verified
          validator records.
        </p>
        <div className="mt-4 max-w-xs">
          <StatCard
            label="Total Platform Assets Staked"
            value={`$${data.totalPlatformTvlUsd} USD`}
            valueTone="success"
          />
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-sm font-semibold">Reward & Fee Methodology</h2>
          <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
            {data.methodology.rewards}
          </p>
        </Card>
        <Card className="p-5">
          <h2 className="text-sm font-semibold">Custody Structure</h2>
          <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
            {data.methodology.custody}
          </p>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold">Active Validators & Providers</h2>
        </div>
        <DataTable
          rows={data.validators}
          columns={validatorCols}
          getKey={(v) => v.id}
          renderMobileCard={(v) => (
            <div className="space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words font-semibold text-[var(--text)]">{v.name}</span>
                <Badge tone={v.healthStatus === 'HEALTHY' ? 'success' : 'warning'}>
                  {v.healthStatus}
                </Badge>
              </div>
              <p className="text-[var(--text-muted)]">
                {v.network} • {v.provider}
              </p>
              <div className="flex flex-wrap justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 tabular-nums">
                <span>Uptime: {v.uptimePct}%</span>
                <span>Commission: {bpsToPercent(v.commissionBps)}%</span>
              </div>
            </div>
          )}
        />
      </Card>
    </div>
  );
}
