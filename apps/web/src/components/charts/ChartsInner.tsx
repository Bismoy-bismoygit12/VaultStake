'use client';

import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface SimpleLineChartProps {
  data: Array<Record<string, unknown>>;
  xKey: string;
  yKey: string;
  seriesName?: string;
  stroke?: string;
  unit?: string;
  dot?: boolean;
  allowDecimals?: boolean;
  minTickGap?: number;
  yAxisWidth?: number;
}

export function SimpleLineChartInner({
  data,
  xKey,
  yKey,
  seriesName,
  stroke = '#0ECB81',
  unit,
  dot = true,
  allowDecimals = true,
  minTickGap = 24,
  yAxisWidth = 44,
}: SimpleLineChartProps) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data}>
        <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
        <XAxis dataKey={xKey} stroke="#848E9C" fontSize={11} minTickGap={minTickGap} />
        <YAxis
          stroke="#848E9C"
          fontSize={11}
          width={yAxisWidth}
          unit={unit}
          allowDecimals={allowDecimals}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: 'var(--panel)',
            borderColor: 'var(--border)',
            borderRadius: '8px',
            fontSize: '12px',
            color: 'var(--text)',
          }}
        />
        <Line
          type="monotone"
          dataKey={yKey}
          name={seriesName}
          stroke={stroke}
          strokeWidth={2}
          dot={dot ? { r: 3 } : false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export interface SimpleBarChartProps {
  data: Array<Record<string, unknown>>;
  xKey: string;
  yKey: string;
  seriesName?: string;
  fill?: string;
  allowDecimals?: boolean;
  minTickGap?: number;
  yAxisWidth?: number;
}

export function SimpleBarChartInner({
  data,
  xKey,
  yKey,
  seriesName,
  fill = '#0ECB81',
  allowDecimals = true,
  minTickGap,
  yAxisWidth = 44,
}: SimpleBarChartProps) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data}>
        <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
        <XAxis dataKey={xKey} stroke="#848E9C" fontSize={11} minTickGap={minTickGap} />
        <YAxis stroke="#848E9C" fontSize={11} width={yAxisWidth} allowDecimals={allowDecimals} />
        <Tooltip
          contentStyle={{
            backgroundColor: 'var(--panel)',
            borderColor: 'var(--border)',
            borderRadius: '8px',
            fontSize: '12px',
            color: 'var(--text)',
          }}
        />
        <Bar dataKey={yKey} name={seriesName} fill={fill} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export interface PriceAreaChartProps {
  data: Array<{ time: string; price: number }>;
  formatPrice: (v: number) => string;
}

export function PriceAreaChartInner({ data, formatPrice }: PriceAreaChartProps) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data}>
        <defs>
          <linearGradient id="priceFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#F0B90B" stopOpacity={0.3} />
            <stop offset="95%" stopColor="#F0B90B" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#2A2A2A" />
        <XAxis dataKey="time" hide />
        <YAxis
          domain={['auto', 'auto']}
          tick={{ fill: '#848E9C', fontSize: 11 }}
          width={56}
          tickFormatter={(v) => `$${formatPrice(v)}`}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: '#141414',
            border: '1px solid #2A2A2A',
            borderRadius: '8px',
            fontSize: '12px',
          }}
          formatter={(val: unknown) => [`$${formatPrice(Number(val))}`, 'Close']}
        />
        <Area
          type="monotone"
          dataKey="price"
          stroke="#F0B90B"
          strokeWidth={2}
          fillOpacity={1}
          fill="url(#priceFill)"
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export interface CandlestickPoint {
  time: string;
  openTimeIso: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  volumeQuote?: number | null;
}

export interface CandlestickChartProps {
  data: CandlestickPoint[];
  baseSymbol: string;
  formatPrice: (v: number) => string;
}

interface InternalCandleDatum extends CandlestickPoint {
  wickRange: [number, number];
  isUp: boolean;
}

function OhlcCandlestickShape(props: {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  payload?: InternalCandleDatum;
}) {
  const { x = 0, y = 0, width = 8, height = 0, payload } = props;
  if (!payload || !Number.isFinite(payload.open) || !Number.isFinite(payload.close)) {
    return null;
  }

  const { open, high, low, close, isUp } = payload;
  const color = isUp ? '#0ECB81' : '#F6465D';
  const cx = x + width / 2;
  const totalPriceSpan = high - low;
  const safeHeight = Math.max(height, 1);

  let bodyTop = y;
  let bodyHeight = 2;
  if (totalPriceSpan > 0 && height > 0) {
    const bodyUpper = Math.max(open, close);
    const bodyLower = Math.min(open, close);
    const upperOffset = ((high - bodyUpper) / totalPriceSpan) * height;
    const lowerOffset = ((high - bodyLower) / totalPriceSpan) * height;
    bodyTop = y + upperOffset;
    bodyHeight = Math.max(2, lowerOffset - upperOffset);
  }

  const candleWidth = Math.max(3, Math.min(width * 0.72, 16));
  const bodyX = cx - candleWidth / 2;

  return (
    <g>
      <line
        x1={cx}
        x2={cx}
        y1={y}
        y2={y + safeHeight}
        stroke={color}
        strokeWidth={1.35}
      />
      <rect
        x={bodyX}
        y={bodyTop}
        width={candleWidth}
        height={bodyHeight}
        fill={color}
        stroke={color}
        rx={0.75}
      />
    </g>
  );
}

function OhlcTooltipContent(props: {
  active?: boolean;
  payload?: Array<{ payload?: InternalCandleDatum }>;
  baseSymbol: string;
  formatPrice: (v: number) => string;
}) {
  const item = props.payload?.[0]?.payload;
  if (!props.active || !item) return null;

  const pctChange =
    item.open > 0 ? (((item.close - item.open) / item.open) * 100).toFixed(2) : '0.00';
  const colorClass = item.isUp ? 'text-[#0ECB81]' : 'text-[#F6465D]';

  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-2.5 text-xs shadow-lg">
      <div className="mb-1.5 font-semibold text-[var(--text)]">
        {new Date(item.openTimeIso).toLocaleString()}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 tabular-nums">
        <span className="text-[var(--text-muted)]">Open:</span>
        <span className="text-right font-medium">${props.formatPrice(item.open)}</span>
        <span className="text-[var(--text-muted)]">High:</span>
        <span className="text-right font-medium">${props.formatPrice(item.high)}</span>
        <span className="text-[var(--text-muted)]">Low:</span>
        <span className="text-right font-medium">${props.formatPrice(item.low)}</span>
        <span className="text-[var(--text-muted)]">Close:</span>
        <span className={`text-right font-semibold ${colorClass}`}>
          ${props.formatPrice(item.close)} ({item.isUp ? '+' : ''}
          {pctChange}%)
        </span>
        <span className="text-[var(--text-muted)]">Volume:</span>
        <span className="text-right font-medium">
          {item.volume >= 1000
            ? `${(item.volume / 1000).toFixed(2)}K`
            : item.volume.toFixed(4)}{' '}
          {props.baseSymbol}
        </span>
      </div>
    </div>
  );
}

export function CandlestickChartInner({
  data,
  baseSymbol,
  formatPrice,
}: CandlestickChartProps) {
  const prepared: InternalCandleDatum[] = React.useMemo(
    () =>
      data.map((d) => ({
        ...d,
        wickRange: [Math.min(d.low, d.open, d.close), Math.max(d.high, d.open, d.close)],
        isUp: d.close >= d.open,
      })),
    [data],
  );

  const [domainMin, domainMax] = React.useMemo(() => {
    if (prepared.length === 0) return [0, 1];
    let min = Infinity;
    let max = -Infinity;
    for (const d of prepared) {
      if (d.wickRange[0] < min) min = d.wickRange[0];
      if (d.wickRange[1] > max) max = d.wickRange[1];
    }
    const pad = Math.max((max - min) * 0.06, min * 0.001);
    return [Math.max(0, min - pad), max + pad];
  }, [prepared]);

  return (
    <div className="flex h-full w-full flex-col gap-1">
      <div className="min-h-0 flex-[3]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={prepared} syncId="ohlcv-market-sync">
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="time" hide />
            <YAxis
              domain={[domainMin, domainMax]}
              tick={{ fill: '#848E9C', fontSize: 11 }}
              width={68}
              tickFormatter={(v) => `$${formatPrice(Number(v))}`}
            />
            <Tooltip
              content={<OhlcTooltipContent baseSymbol={baseSymbol} formatPrice={formatPrice} />}
            />
            <Bar
              dataKey="wickRange"
              isAnimationActive={false}
              shape={<OhlcCandlestickShape />}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={prepared} syncId="ohlcv-market-sync">
            <XAxis
              dataKey="time"
              tick={{ fill: '#848E9C', fontSize: 10 }}
              minTickGap={28}
            />
            <YAxis
              tick={{ fill: '#848E9C', fontSize: 10 }}
              width={68}
              tickFormatter={(v) => {
                const n = Number(v);
                if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
                if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
                return n.toFixed(1);
              }}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: 'var(--panel)',
                borderColor: 'var(--border)',
                borderRadius: '8px',
                fontSize: '11px',
                color: 'var(--text)',
              }}
              formatter={(val: unknown) => [
                `${Number(val).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${baseSymbol}`,
                'Volume',
              ]}
            />
            <Bar dataKey="volume" isAnimationActive={false} radius={[2, 2, 0, 0]}>
              {prepared.map((entry, idx) => (
                <Cell
                  key={`${entry.openTimeIso}-${idx}`}
                  fill={entry.isUp ? 'rgba(14, 203, 129, 0.55)' : 'rgba(246, 70, 93, 0.55)'}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
