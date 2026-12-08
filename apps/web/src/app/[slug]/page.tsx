'use client';

import React, { use, useEffect, useState } from 'react';
import { SupportedLocale } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';

interface CmsPagePayload {
  slug: string;
  titleEn: string;
  titleBn: string;
  bodyEn: string;
  bodyBn: string;
  version: string;
  publishedAt: string | null;
}

export default function PublicCmsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const { locale } = useApp();
  const [page, setPage] = useState<CmsPagePayload | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    apiFetch<CmsPagePayload>(`/cms/pages/${slug}`)
      .then(setPage)
      .catch(() => setError(true));
  }, [slug]);

  if (error) {
    return (
      <Card className="mx-auto max-w-2xl">
        <EmptyState title="Requested page not found." />
      </Card>
    );
  }

  if (!page) return <CardSkeleton count={2} />;

  const isBn = locale === SupportedLocale.BN;

  return (
    <Card className="mx-auto max-w-3xl p-4 sm:p-8">
      <article>
        <div className="border-b border-[var(--border)] pb-4">
          <Badge tone="primary">Version {page.version}</Badge>
          <h1 className="mt-2 break-words text-xl font-bold text-[var(--text)] sm:text-2xl">
            {isBn ? page.titleBn : page.titleEn}
          </h1>
        </div>
        <div className="mt-5 break-words whitespace-pre-line text-sm leading-relaxed text-[var(--text)]">
          {isBn ? page.bodyBn : page.bodyEn}
        </div>
      </article>
    </Card>
  );
}
