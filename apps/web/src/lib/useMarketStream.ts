'use client';

import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import {
  mergeNormalizedTickers,
  SOCKET_EVENTS,
  SOCKET_NAMESPACES,
  type NormalizedMarketTicker,
} from '@staking/shared';
import { SOCKET_URL } from '@/lib/api';

export function useMarketStream(subscribeSymbol?: string) {
  const [connected, setConnected] = useState(false);
  const [latestTickers, setLatestTickers] = useState<Map<string, NormalizedMarketTicker>>(
    () => new Map(),
  );
  const [providerFeedStatuses, setProviderFeedStatuses] = useState<Record<string, string>>({});

  useEffect(() => {
    const socket = io(`${SOCKET_URL}${SOCKET_NAMESPACES.MARKETS}`, {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
    });

    socket.on('connect', () => {
      setConnected(true);
      if (subscribeSymbol) {
        socket.emit('subscribe:market', subscribeSymbol);
      }
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on(SOCKET_EVENTS.MARKET_TICKER_UPDATED, (ticker: NormalizedMarketTicker) => {
      if (!ticker?.providerSlug || !ticker?.normalizedSymbol) return;
      if (subscribeSymbol && ticker.normalizedSymbol !== subscribeSymbol) return;
      const key = `${ticker.providerSlug}:${ticker.normalizedSymbol}`;
      setLatestTickers((prev) => {
        const next = new Map(prev);
        next.set(key, mergeNormalizedTickers(prev.get(key), ticker));
        return next;
      });
    });

    socket.on(
      SOCKET_EVENTS.MARKET_FEED_STATUS_UPDATED,
      (payload: { providerSlug?: string; status?: string }) => {
        if (!payload?.providerSlug || !payload?.status) return;
        setProviderFeedStatuses((prev) => ({
          ...prev,
          [payload.providerSlug!]: payload.status!,
        }));
      },
    );

    return () => {
      if (subscribeSymbol) {
        socket.emit('unsubscribe:market', subscribeSymbol);
      }
      socket.disconnect();
    };
  }, [subscribeSymbol]);

  return { connected, latestTickers, providerFeedStatuses };
}
