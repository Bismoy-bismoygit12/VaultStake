'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Shield } from 'lucide-react';
import { useApp } from '@/components/Providers';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { apiFetch, EXCHANGE_NAME } from '@/lib/api';

interface Persona {
  token: string;
  label: string;
  kycStatus: string;
}

export default function SsoSandboxPage() {
  const router = useRouter();
  const { refreshAccount } = useApp();
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ personas: Persona[] }>('/auth/sandbox/personas')
      .then((res) => setPersonas(res.personas))
      .catch((e) =>
        setError(
          e instanceof Error
            ? e.message
            : 'Sandbox SSO is only available when ADAPTER_MODE=sandbox.'
        )
      )
      .finally(() => setLoading(false));
  }, []);

  async function selectPersona(token: string) {
    setError(null);
    try {
      await apiFetch('/auth/sso/callback', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      await refreshAccount();
      router.push('/dashboard');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'SSO callback failed');
    }
  }

  return (
    <div className="mx-auto max-w-lg py-6 sm:py-10">
      <Card className="p-6">
        <div className="mb-3 flex items-center gap-2 text-[var(--primary)]">
          <Shield className="h-5 w-5" />
          <span className="text-xs font-semibold uppercase tracking-wider">
            Development Sandbox SSO
          </span>
        </div>
        <h1 className="text-xl font-bold text-[var(--text)]">
          Simulate {EXCHANGE_NAME} Single Sign-On
        </h1>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Select a sandbox exchange user persona to test KYC, country restriction, account
          suspension, and staking workflows locally.
        </p>

        {loading ? <p className="mt-4 text-xs text-[var(--text-muted)]">Loading personas...</p> : null}
        {error ? <p className="mt-4 text-xs text-[var(--danger)]">{error}</p> : null}

        <div className="mt-5 space-y-2.5">
          {personas.map((p) => (
            <button
              key={p.token}
              type="button"
              onClick={() => void selectPersona(p.token)}
              className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-left transition hover:border-[var(--primary)] hover:bg-[var(--panel-hover)]"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-[var(--text)]">{p.label}</p>
                <p className="truncate text-[11px] text-[var(--text-muted)]">
                  Token: {p.token} • KYC: {p.kycStatus}
                </p>
              </div>
              <Badge tone="primary" className="shrink-0 whitespace-nowrap">Sign In</Badge>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}
