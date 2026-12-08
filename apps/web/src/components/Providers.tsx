'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { io, type Socket } from 'socket.io-client';
import type { ConnectedWalletProfile } from '@staking/shared';
import {
  bnMessages,
  enMessages,
  SOCKET_EVENTS,
  SupportedLocale,
  ThemePreference,
} from '@staking/shared';
import { apiFetch, SOCKET_URL } from '@/lib/api';

const LazyConnectWalletModal = dynamic(
  () => import('@/components/wallet/ConnectWalletModal').then((m) => m.ConnectWalletModal),
  { ssr: false }
);

export interface AccountProfile {
  id: string;
  exchangeUserId: string;
  email: string;
  fullName: string;
  countryCode: string;
  kycStatus: 'VERIFIED' | 'PENDING' | 'REJECTED';
  accountStatus: 'ACTIVE' | 'RESTRICTED' | 'SUSPENDED';
  isStakingRestricted: boolean;
  restrictionReason: string | null;
  countryRestricted: boolean;
  countryRestrictionReason: string | null;
  eligibleToStake: boolean;
  authMethod?: string;
  primaryWalletAddress?: string | null;
  primaryChainType?: 'EVM' | 'SOLANA' | 'COSMOS' | null;
  wallets?: ConnectedWalletProfile[];
  lastLoginAt?: string | null;
  createdAt?: string;
  termsAccepted: boolean;
  preferences: {
    theme: ThemePreference;
    locale: SupportedLocale;
    onboardingCompleted: boolean;
  };
  exchangeLinks: {
    depositUrl: string;
    kycUrl: string;
    supportUrl: string;
  };
}

interface AppContextValue {
  account: AccountProfile | null;
  loadingAuth: boolean;
  refreshAccount: () => Promise<void>;
  locale: SupportedLocale;
  setLocale: (l: SupportedLocale) => Promise<void>;
  t: typeof enMessages;
  theme: ThemePreference;
  setTheme: (th: ThemePreference) => Promise<void>;
  socket: Socket | null;
  lastSocketTick: number;
  openConnectWallet: (mode?: 'login' | 'link') => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

function applyThemeToDom(theme: ThemePreference) {
  if (typeof document === 'undefined') return;
  let resolved: 'dark' | 'light' = 'dark';
  if (theme === ThemePreference.LIGHT) {
    resolved = 'light';
  } else if (theme === ThemePreference.SYSTEM) {
    resolved = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', resolved);
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [account, setAccount] = useState<AccountProfile | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [locale, setLocaleState] = useState<SupportedLocale>(SupportedLocale.EN);
  const [theme, setThemeState] = useState<ThemePreference>(ThemePreference.DARK);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [lastSocketTick, setLastSocketTick] = useState(0);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [walletModalMode, setWalletModalMode] = useState<'login' | 'link'>('login');

  const refreshAccount = useCallback(async () => {
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
      setLoadingAuth(false);
      return;
    }
    try {
      const status = await apiFetch<{ authenticated: boolean }>('/auth/status');
      if (!status?.authenticated) {
        setAccount(null);
        return;
      }
      const profile = await apiFetch<AccountProfile>('/account/me');
      setAccount(profile);
      if (profile.preferences?.locale) {
        setLocaleState(profile.preferences.locale);
      }
      if (profile.preferences?.theme) {
        setThemeState(profile.preferences.theme);
        applyThemeToDom(profile.preferences.theme);
      }
    } catch {
      setAccount(null);
    } finally {
      setLoadingAuth(false);
    }
  }, []);

  useEffect(() => {
    const savedTheme =
      typeof window !== 'undefined'
        ? (localStorage.getItem('staking_theme') as ThemePreference | null)
        : null;
    const savedLocale =
      typeof window !== 'undefined'
        ? (localStorage.getItem('staking_locale') as SupportedLocale | null)
        : null;

    if (savedTheme) {
      setThemeState(savedTheme);
      applyThemeToDom(savedTheme);
    } else {
      applyThemeToDom(ThemePreference.DARK);
    }
    if (savedLocale) setLocaleState(savedLocale);

    void refreshAccount();

    const onUnauthorized = () => setAccount(null);
    window.addEventListener('staking:unauthorized', onUnauthorized);
    return () => window.removeEventListener('staking:unauthorized', onUnauthorized);
  }, [refreshAccount]);

  useEffect(() => {
    if (!account) {
      socket?.disconnect();
      setSocket(null);
      return;
    }

    const s = io(SOCKET_URL, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });

    const bump = () => setLastSocketTick(Date.now());
    s.on(SOCKET_EVENTS.STAKING_STATUS_UPDATED, bump);
    s.on(SOCKET_EVENTS.UNSTAKING_STATUS_UPDATED, bump);
    s.on(SOCKET_EVENTS.UNBONDING_PROGRESS_UPDATED, bump);
    s.on(SOCKET_EVENTS.REWARDS_CREDITED, bump);
    s.on(SOCKET_EVENTS.BALANCES_REFRESH_REQUIRED, bump);
    s.on(SOCKET_EVENTS.NOTIFICATION_CREATED, bump);
    s.on(SOCKET_EVENTS.ONCHAIN_TX_UPDATED, bump);
    s.on(SOCKET_EVENTS.WALLET_LIST_UPDATED, () => {
      bump();
      void refreshAccount();
    });

    setSocket(s);
    return () => {
      s.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id]);

  const setLocale = useCallback(
    async (l: SupportedLocale) => {
      setLocaleState(l);
      if (typeof window !== 'undefined') localStorage.setItem('staking_locale', l);
      if (account) {
        await apiFetch('/account/preferences', {
          method: 'PATCH',
          body: JSON.stringify({ locale: l }),
        }).catch(() => undefined);
      }
    },
    [account]
  );

  const setTheme = useCallback(
    async (th: ThemePreference) => {
      setThemeState(th);
      applyThemeToDom(th);
      if (typeof window !== 'undefined') localStorage.setItem('staking_theme', th);
      if (account) {
        await apiFetch('/account/preferences', {
          method: 'PATCH',
          body: JSON.stringify({ theme: th }),
        }).catch(() => undefined);
      }
    },
    [account]
  );

  const t = (locale === SupportedLocale.BN ? bnMessages : enMessages) as typeof enMessages;

  const openConnectWallet = useCallback((mode: 'login' | 'link' = 'login') => {
    setWalletModalMode(mode);
    setWalletModalOpen(true);
  }, []);

  return (
    <AppContext.Provider
      value={{
        account,
        loadingAuth,
        refreshAccount,
        locale,
        setLocale,
        t,
        theme,
        setTheme,
        socket,
        lastSocketTick,
        openConnectWallet,
      }}
    >
      {walletModalOpen ? (
        <LazyConnectWalletModal
          open={walletModalOpen}
          mode={walletModalMode}
          onClose={() => setWalletModalOpen(false)}
        />
      ) : null}
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside Providers');
  return ctx;
}
