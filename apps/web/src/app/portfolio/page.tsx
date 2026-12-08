'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { TableSkeleton } from '@/components/ui/Skeleton';

export default function PortfolioRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/assets');
  }, [router]);

  return (
    <div className="py-8">
      <TableSkeleton rows={4} />
    </div>
  );
}
