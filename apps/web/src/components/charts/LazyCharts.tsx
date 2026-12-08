'use client';

import dynamic from 'next/dynamic';
import type {
  CandlestickChartProps,
  PriceAreaChartProps,
  SimpleBarChartProps,
  SimpleLineChartProps,
} from './ChartsInner';

const ChartSkeleton = () => (
  <div className="h-full w-full animate-pulse rounded-lg bg-[var(--bg-canvas)]" />
);

export const LazyLineChart = dynamic<SimpleLineChartProps>(
  () => import('./ChartsInner').then((m) => m.SimpleLineChartInner),
  { ssr: false, loading: ChartSkeleton }
);

export const LazyBarChart = dynamic<SimpleBarChartProps>(
  () => import('./ChartsInner').then((m) => m.SimpleBarChartInner),
  { ssr: false, loading: ChartSkeleton }
);

export const LazyPriceAreaChart = dynamic<PriceAreaChartProps>(
  () => import('./ChartsInner').then((m) => m.PriceAreaChartInner),
  { ssr: false, loading: ChartSkeleton }
);

export const LazyCandlestickChart = dynamic<CandlestickChartProps>(
  () => import('./ChartsInner').then((m) => m.CandlestickChartInner),
  { ssr: false, loading: ChartSkeleton }
);
