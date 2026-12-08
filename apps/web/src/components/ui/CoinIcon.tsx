'use client';

import React, { useState } from 'react';
import Image from 'next/image';

const COIN_COLORS: Record<string, { bg: string; fg: string }> = {
  ETH: { bg: '#627EEA', fg: '#FFFFFF' },
  SOL: { bg: '#9945FF', fg: '#FFFFFF' },
  DOT: { bg: '#E6007A', fg: '#FFFFFF' },
  ATOM: { bg: '#2E3148', fg: '#FFFFFF' },
  BTC: { bg: '#F7931A', fg: '#FFFFFF' },
  BNB: { bg: '#F0B90B', fg: '#0B0B0B' },
  USDT: { bg: '#26A17B', fg: '#FFFFFF' },
};

export function CoinIcon({
  ticker,
  name,
  logoUrl,
  size = 32,
}: {
  ticker: string;
  name?: string;
  logoUrl?: string | null;
  size?: number;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const symbol = ticker.toUpperCase();
  const palette = COIN_COLORS[symbol] ?? { bg: '#2B2B2B', fg: '#F0B90B' };

  if (logoUrl && !imgFailed) {
    return (
      <span
        className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--border)] bg-[var(--chip)]"
        style={{ width: size, height: size }}
      >
        <Image
          src={logoUrl}
          alt={name ?? symbol}
          width={size}
          height={size}
          sizes={`${size}px`}
          className="h-full w-full object-cover"
          onError={() => setImgFailed(true)}
        />
      </span>
    );
  }

  return (
    <span
      aria-label={name ?? symbol}
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold tracking-tight"
      style={{
        width: size,
        height: size,
        backgroundColor: palette.bg,
        color: palette.fg,
        fontSize: Math.max(10, Math.round(size * 0.34)),
      }}
    >
      {symbol.slice(0, 4)}
    </span>
  );
}
