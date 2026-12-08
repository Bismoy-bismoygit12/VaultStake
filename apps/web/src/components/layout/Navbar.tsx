'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  ChevronDown,
  Coins,
  ExternalLink,
  HelpCircle,
  Layers,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Settings,
  Shield,
  Sun,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { SupportedLocale, ThemePreference } from '@staking/shared';
import { useApp } from '@/components/Providers';
import {
  apiFetch,
  EXCHANGE_MARKETS_URL,
  EXCHANGE_NAME,
  EXCHANGE_TRADE_URL,
} from '@/lib/api';

export interface NotificationItem {
  id: string;
  titleEn: string;
  titleBn: string;
  bodyEn: string;
  bodyBn: string;
  linkUrl: string | null;
  isRead: boolean;
  createdAt: string;
}

export function Navbar({
  notifications,
  unreadCount,
  onMarkRead,
  onMarkAllRead,
  onLogin,
  onLogout,
}: {
  notifications: NotificationItem[];
  unreadCount: number;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onLogin: () => void;
  onLogout: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { account, t, locale, setLocale, theme, setTheme, openConnectWallet } = useApp();

  const [openDropdown, setOpenDropdown] = useState<'trade' | 'earn' | 'more' | null>(null);
  const [bellOpen, setBellOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [accordion, setAccordion] = useState<'trade' | 'earn' | 'more' | null>('earn');

  const navRef = useRef<HTMLDivElement>(null);

  const isMarketsActive = pathname.startsWith('/markets');

  const isEarnActive =
    pathname === '/' ||
    pathname.startsWith('/explore') ||
    pathname.startsWith('/staking') ||
    pathname.startsWith('/rewards');

  const isMoreActive =
    pathname.startsWith('/transparency') ||
    pathname.startsWith('/help') ||
    pathname.startsWith('/staking-terms');

  const isDark = theme !== ThemePreference.LIGHT;

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
        setBellOpen(false);
        setProfileOpen(false);
      }
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpenDropdown(null);
        setBellOpen(false);
        setProfileOpen(false);
        setDrawerOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [drawerOpen]);

  function toggleTheme() {
    void setTheme(isDark ? ThemePreference.LIGHT : ThemePreference.DARK);
  }

  return (
    <>
      <header
        ref={navRef}
        className="sticky top-0 z-50 shrink-0 border-b border-[var(--border)] bg-[var(--header-bg)] text-[var(--text)] safe-top"
      >
        <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-4 lg:px-6">
          {/* LEFT: Logo + Primary Nav Links */}
          <div className="flex min-w-0 items-center gap-3 xl:gap-6">
            <Link href="/" className="flex min-w-0 items-center gap-2 sm:gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)] text-[var(--primary-text)]">
                <Coins className="h-4 w-4 font-bold" />
              </span>
              <span className="truncate text-sm font-bold tracking-tight text-[var(--text)] sm:text-base">
                {t.common.brandName}
              </span>
            </Link>

            <nav className="hidden items-center gap-0.5 lg:flex xl:gap-1" aria-label="Primary navigation">
              <Link
                href="/markets"
                className={`flex h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-sm font-medium transition xl:px-3 ${
                  isMarketsActive
                    ? 'text-[var(--primary)] font-semibold'
                    : 'text-[var(--text)] hover:text-[var(--primary)]'
                }`}
              >
                <span>Markets</span>
              </Link>

              {/* Trade Dropdown */}
              <div
                className="relative"
                onMouseEnter={() => setOpenDropdown('trade')}
                onMouseLeave={() => setOpenDropdown((c) => (c === 'trade' ? null : c))}
              >
                <button
                  type="button"
                  onClick={() => setOpenDropdown((c) => (c === 'trade' ? null : 'trade'))}
                  className="flex h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-sm font-medium text-[var(--text)] transition hover:text-[var(--primary)] xl:px-3"
                >
                  <span>Trade</span>
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                </button>
                {openDropdown === 'trade' ? (
                  <div className="absolute left-0 top-full w-52 pt-1">
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-1.5 text-xs shadow-2xl">
                      <a
                        href={EXCHANGE_TRADE_URL}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between rounded-lg px-3 py-2.5 text-[var(--text)] hover:bg-[var(--panel-hover)] hover:text-[var(--primary)]"
                      >
                        <span>Spot Exchange</span>
                        <ExternalLink className="h-3 w-3 text-[var(--text-muted)]" />
                      </a>
                      <a
                        href={`${EXCHANGE_TRADE_URL}/convert`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between rounded-lg px-3 py-2.5 text-[var(--text)] hover:bg-[var(--panel-hover)] hover:text-[var(--primary)]"
                      >
                        <span>Convert</span>
                        <ExternalLink className="h-3 w-3 text-[var(--text-muted)]" />
                      </a>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Earn Dropdown */}
              <div
                className="relative"
                onMouseEnter={() => setOpenDropdown('earn')}
                onMouseLeave={() => setOpenDropdown((c) => (c === 'earn' ? null : c))}
              >
                <button
                  type="button"
                  onClick={() => setOpenDropdown((c) => (c === 'earn' ? null : 'earn'))}
                  className={`flex h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-sm font-semibold transition xl:px-3 ${
                    isEarnActive
                      ? 'text-[var(--primary)]'
                      : 'text-[var(--text)] hover:text-[var(--primary)]'
                  }`}
                >
                  <span>Earn</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
                {openDropdown === 'earn' ? (
                  <div className="absolute left-0 top-full w-56 pt-1">
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-1.5 text-xs shadow-2xl">
                      <Link
                        href="/"
                        onClick={() => setOpenDropdown(null)}
                        className="flex items-center justify-between rounded-lg px-3 py-2.5 font-medium text-[var(--text)] hover:bg-[var(--panel-hover)] hover:text-[var(--primary)]"
                      >
                        <span>Staking</span>
                        <span className="rounded bg-[var(--primary)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--primary)]">
                          Featured
                        </span>
                      </Link>
                      <Link
                        href="/explore"
                        onClick={() => setOpenDropdown(null)}
                        className="block rounded-lg px-3 py-2.5 font-medium text-[var(--text)] hover:bg-[var(--panel-hover)] hover:text-[var(--primary)]"
                      >
                        Explore All Coins
                      </Link>
                      <Link
                        href="/staking"
                        onClick={() => setOpenDropdown(null)}
                        className="block rounded-lg px-3 py-2.5 font-medium text-[var(--text)] hover:bg-[var(--panel-hover)] hover:text-[var(--primary)]"
                      >
                        My Staking
                      </Link>
                      <Link
                        href="/rewards"
                        onClick={() => setOpenDropdown(null)}
                        className="block rounded-lg px-3 py-2.5 font-medium text-[var(--text)] hover:bg-[var(--panel-hover)] hover:text-[var(--primary)]"
                      >
                        Rewards History
                      </Link>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* More Dropdown */}
              <div
                className="relative"
                onMouseEnter={() => setOpenDropdown('more')}
                onMouseLeave={() => setOpenDropdown((c) => (c === 'more' ? null : c))}
              >
                <button
                  type="button"
                  onClick={() => setOpenDropdown((c) => (c === 'more' ? null : 'more'))}
                  className={`flex h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-sm font-medium transition xl:px-3 ${
                    isMoreActive
                      ? 'text-[var(--primary)]'
                      : 'text-[var(--text)] hover:text-[var(--primary)]'
                  }`}
                >
                  <span>More</span>
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                </button>
                {openDropdown === 'more' ? (
                  <div className="absolute left-0 top-full w-56 pt-1">
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-1.5 text-xs shadow-2xl">
                      <Link
                        href="/dashboard"
                        onClick={() => setOpenDropdown(null)}
                        className="block rounded-lg px-3 py-2.5 text-[var(--text)] hover:bg-[var(--panel-hover)] hover:text-[var(--primary)]"
                      >
                        Portfolio Dashboard
                      </Link>
                      <Link
                        href="/transparency"
                        onClick={() => setOpenDropdown(null)}
                        className="block rounded-lg px-3 py-2.5 text-[var(--text)] hover:bg-[var(--panel-hover)] hover:text-[var(--primary)]"
                      >
                        Validator Transparency
                      </Link>
                      <Link
                        href="/help"
                        onClick={() => setOpenDropdown(null)}
                        className="block rounded-lg px-3 py-2.5 text-[var(--text)] hover:bg-[var(--panel-hover)] hover:text-[var(--primary)]"
                      >
                        Help Center & FAQ
                      </Link>
                      <Link
                        href="/staking-terms"
                        onClick={() => setOpenDropdown(null)}
                        className="block rounded-lg px-3 py-2.5 text-[var(--text)] hover:bg-[var(--panel-hover)] hover:text-[var(--primary)]"
                      >
                        Terms & Risk Disclosure
                      </Link>
                    </div>
                  </div>
                ) : null}
              </div>
            </nav>
          </div>

          {/* RIGHT: Assets, Orders, Bell, Profile, Theme, Settings, Hamburger */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <div className="hidden items-center gap-0.5 lg:flex xl:gap-1">
              <Link
                href="/assets"
                className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-2 text-sm font-medium transition xl:px-3 ${
                  pathname.startsWith('/assets') || pathname.startsWith('/portfolio')
                    ? 'text-[var(--primary)]'
                    : 'text-[var(--text)] hover:text-[var(--primary)]'
                }`}
              >
                Assets
              </Link>
              <Link
                href="/transactions"
                className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-2 text-sm font-medium transition xl:px-3 ${
                  pathname.startsWith('/transactions')
                    ? 'text-[var(--primary)]'
                    : 'text-[var(--text)] hover:text-[var(--primary)]'
                }`}
              >
                Orders
              </Link>
            </div>

            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                aria-label="Notifications"
                onClick={() => {
                  setBellOpen((v) => !v);
                  setProfileOpen(false);
                }}
                className="relative flex h-10 w-10 sm:h-11 sm:w-11 lg:h-9 lg:w-9 items-center justify-center rounded-md text-[var(--text)] transition hover:opacity-80"
              >
                <Bell className="h-5 w-5" />
                {unreadCount > 0 ? (
                  <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--primary)] px-1 text-[10px] font-bold text-[var(--primary-text)] tabular-nums">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                ) : null}
              </button>

              {bellOpen ? (
                <div className="fixed inset-x-3 top-[calc(3.75rem+env(safe-area-inset-top))] z-50 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-3 text-xs shadow-2xl">
                  <div className="mb-2 flex items-center justify-between border-b border-[var(--border)] pb-2">
                    <span className="font-semibold text-[var(--text)]">Notifications</span>
                    {account && unreadCount > 0 ? (
                      <button
                        type="button"
                        onClick={onMarkAllRead}
                        className="text-[11px] font-medium text-[var(--primary)] hover:underline"
                      >
                        Mark all read
                      </button>
                    ) : null}
                  </div>
                  <div className="max-h-72 space-y-2 overflow-y-auto">
                    {!account ? (
                      <p className="py-4 text-center text-[var(--text-muted)]">
                        Sign in to receive staking and reward notifications.
                      </p>
                    ) : notifications.length === 0 ? (
                      <p className="py-4 text-center text-[var(--text-muted)]">
                        No notifications yet.
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            onMarkRead(n.id);
                            if (n.linkUrl) {
                              setBellOpen(false);
                              router.push(n.linkUrl);
                            }
                          }}
                          className={`block w-full rounded-lg p-2.5 text-left transition ${
                            n.isRead
                              ? 'text-[var(--text-muted)] hover:bg-[var(--panel-hover)]'
                              : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--primary)]'
                          }`}
                        >
                          <p className="font-semibold">
                            {locale === SupportedLocale.BN ? n.titleBn : n.titleEn}
                          </p>
                          <p className="mt-0.5 text-[11px] opacity-85">
                            {locale === SupportedLocale.BN ? n.bodyBn : n.bodyEn}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Connect Wallet / Connected Wallet Pill */}
            <button
              type="button"
              onClick={() => (account ? router.push('/wallets') : openConnectWallet('login'))}
              className="hidden sm:inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-[var(--primary)] px-2.5 xl:px-3 text-xs font-semibold text-[var(--primary-text)] transition hover:bg-[var(--primary-hover)]"
            >
              <Wallet className="h-3.5 w-3.5 shrink-0" />
              <span>
                {account?.primaryWalletAddress
                  ? `${account.primaryWalletAddress.slice(0, 6)}...${account.primaryWalletAddress.slice(-4)}`
                  : 'Connect Wallet'}
              </span>
            </button>

            {/* Profile / Account Dropdown */}
            <div className="relative">
              <button
                type="button"
                aria-label="Account menu"
                onClick={() => {
                  setProfileOpen((v) => !v);
                  setBellOpen(false);
                }}
                className="flex h-10 w-10 sm:h-11 sm:w-11 lg:h-9 lg:w-9 items-center justify-center rounded-md text-[var(--text)] transition hover:opacity-80"
              >
                <User className="h-5 w-5" />
              </button>

              {profileOpen ? (
                <div className="fixed inset-x-3 top-[calc(3.75rem+env(safe-area-inset-top))] z-50 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-60 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-2 text-xs shadow-2xl">
                  {account ? (
                    <>
                      <div className="border-b border-[var(--border)] px-3 py-2.5">
                        <p className="truncate font-semibold text-[var(--text)]">
                          {account.fullName}
                        </p>
                        <p className="truncate text-[11px] text-[var(--text-muted)]">
                          {account.email}
                        </p>
                        <p className="mt-1 text-[10px] font-medium text-[var(--success)]">
                          KYC: {account.kycStatus} • {account.countryCode}
                        </p>
                      </div>
                      <div className="py-1">
                        <Link
                          href="/dashboard"
                          onClick={() => setProfileOpen(false)}
                          className="flex items-center gap-2 rounded-lg px-3 py-2 text-[var(--text)] hover:bg-[var(--panel-hover)]"
                        >
                          <User className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                          <span>Profile & Overview</span>
                        </Link>
                        <Link
                          href="/wallets"
                          onClick={() => setProfileOpen(false)}
                          className="flex items-center gap-2 rounded-lg px-3 py-2 text-[var(--text)] hover:bg-[var(--panel-hover)]"
                        >
                          <Wallet className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                          <span>Connected Wallets ({account.wallets?.length ?? 0})</span>
                        </Link>
                        <a
                          href={account.exchangeLinks.kycUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center justify-between rounded-lg px-3 py-2 text-[var(--text)] hover:bg-[var(--panel-hover)]"
                        >
                          <span className="flex items-center gap-2">
                            <Shield className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                            Security & 2FA
                          </span>
                          <ExternalLink className="h-3 w-3 text-[var(--text-muted)]" />
                        </a>
                        <Link
                          href="/help"
                          onClick={() => setProfileOpen(false)}
                          className="flex items-center gap-2 rounded-lg px-3 py-2 text-[var(--text)] hover:bg-[var(--panel-hover)]"
                        >
                          <Settings className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                          <span>Settings</span>
                        </Link>
                      </div>
                      <div className="border-t border-[var(--border)] pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setProfileOpen(false);
                            onLogout();
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[var(--danger)] hover:bg-[var(--panel-hover)]"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <span>{t.nav.logout}</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="space-y-2 p-2 text-center">
                      <p className="text-[var(--text-muted)]">
                        Sign in with your Web3 wallet or {EXCHANGE_NAME} SSO.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          openConnectWallet('login');
                        }}
                        className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-md bg-[var(--primary)] px-3 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
                      >
                        <Wallet className="h-3.5 w-3.5" />
                        <span>Connect Wallet</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          onLogin();
                        }}
                        className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-md border border-[var(--border)] bg-[var(--chip)] px-3 py-2 font-medium text-[var(--text)] hover:border-[var(--primary)]"
                      >
                        <LogIn className="h-3.5 w-3.5" />
                        <span>{t.nav.loginWithExchange}</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {/* Theme Toggle (Desktop) */}
            <button
              type="button"
              aria-label="Toggle dark/light theme"
              onClick={toggleTheme}
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="hidden lg:flex h-9 w-9 items-center justify-center rounded-md text-[var(--text)] transition hover:opacity-80"
            >
              {isDark ? <Moon className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
            </button>

            {/* Settings Icon (Desktop) */}
            <Link
              href="/help"
              aria-label="Help & Settings"
              className="hidden lg:flex h-9 w-9 items-center justify-center rounded-md text-[var(--text)] transition hover:opacity-80"
            >
              <Settings className="h-5 w-5" />
            </Link>

            {/* Mobile Hamburger Button (< lg) */}
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setDrawerOpen(true)}
              className="flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-md text-[var(--text)] transition hover:opacity-80 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Slide-in Mobile/Tablet Drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-[60] flex justify-end lg:hidden">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-10 flex h-full w-80 max-w-[85vw] flex-col border-l border-[var(--border)] bg-[var(--panel)] text-[var(--text)] shadow-2xl safe-top safe-bottom">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border)] px-4">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--primary)] text-[var(--primary-text)]">
                  <Coins className="h-4 w-4" />
                </span>
                <span className="text-sm font-bold">{t.common.brandName}</span>
              </div>
              <button
                type="button"
                aria-label="Close drawer"
                onClick={() => setDrawerOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto p-3 text-sm">
              <Link
                href="/markets"
                onClick={() => setDrawerOpen(false)}
                className={`flex min-h-[44px] items-center justify-between rounded-lg px-3 py-2.5 font-medium hover:bg-[var(--panel-hover)] ${
                  isMarketsActive ? 'text-[var(--primary)]' : ''
                }`}
              >
                <span>Markets</span>
              </Link>

              {/* Trade Accordion */}
              <div>
                <button
                  type="button"
                  onClick={() => setAccordion((c) => (c === 'trade' ? null : 'trade'))}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 py-2.5 font-medium hover:bg-[var(--panel-hover)]"
                >
                  <span>Trade</span>
                  <ChevronDown
                    className={`h-4 w-4 transition ${accordion === 'trade' ? 'rotate-180' : ''}`}
                  />
                </button>
                {accordion === 'trade' ? (
                  <div className="ml-3 space-y-1 border-l border-[var(--border)] pl-3 text-xs">
                    <a
                      href={EXCHANGE_TRADE_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-h-[40px] items-center justify-between rounded-md px-2 text-[var(--text-muted)] hover:text-[var(--text)]"
                    >
                      <span>Spot Exchange</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                    <a
                      href={`${EXCHANGE_TRADE_URL}/convert`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-h-[40px] items-center justify-between rounded-md px-2 text-[var(--text-muted)] hover:text-[var(--text)]"
                    >
                      <span>Convert</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                ) : null}
              </div>

              {/* Earn Accordion */}
              <div>
                <button
                  type="button"
                  onClick={() => setAccordion((c) => (c === 'earn' ? null : 'earn'))}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 py-2.5 font-semibold hover:bg-[var(--panel-hover)] ${
                    isEarnActive ? 'text-[var(--primary)]' : ''
                  }`}
                >
                  <span>Earn</span>
                  <ChevronDown
                    className={`h-4 w-4 transition ${accordion === 'earn' ? 'rotate-180' : ''}`}
                  />
                </button>
                {accordion === 'earn' ? (
                  <div className="ml-3 space-y-1 border-l border-[var(--border)] pl-3 text-xs">
                    <Link
                      href="/"
                      onClick={() => setDrawerOpen(false)}
                      className="flex min-h-[40px] items-center rounded-md px-2 text-[var(--text)] hover:text-[var(--primary)]"
                    >
                      Staking
                    </Link>
                    <Link
                      href="/explore"
                      onClick={() => setDrawerOpen(false)}
                      className="flex min-h-[40px] items-center rounded-md px-2 text-[var(--text)] hover:text-[var(--primary)]"
                    >
                      Explore All Coins
                    </Link>
                    <Link
                      href="/staking"
                      onClick={() => setDrawerOpen(false)}
                      className="flex min-h-[40px] items-center rounded-md px-2 text-[var(--text)] hover:text-[var(--primary)]"
                    >
                      My Staking
                    </Link>
                    <Link
                      href="/rewards"
                      onClick={() => setDrawerOpen(false)}
                      className="flex min-h-[40px] items-center rounded-md px-2 text-[var(--text)] hover:text-[var(--primary)]"
                    >
                      Rewards
                    </Link>
                  </div>
                ) : null}
              </div>

              {/* More Accordion */}
              <div>
                <button
                  type="button"
                  onClick={() => setAccordion((c) => (c === 'more' ? null : 'more'))}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 py-2.5 font-medium hover:bg-[var(--panel-hover)]"
                >
                  <span>More</span>
                  <ChevronDown
                    className={`h-4 w-4 transition ${accordion === 'more' ? 'rotate-180' : ''}`}
                  />
                </button>
                {accordion === 'more' ? (
                  <div className="ml-3 space-y-1 border-l border-[var(--border)] pl-3 text-xs">
                    <Link
                      href="/dashboard"
                      onClick={() => setDrawerOpen(false)}
                      className="flex min-h-[40px] items-center rounded-md px-2 text-[var(--text-muted)] hover:text-[var(--text)]"
                    >
                      Dashboard
                    </Link>
                    <Link
                      href="/transparency"
                      onClick={() => setDrawerOpen(false)}
                      className="flex min-h-[40px] items-center rounded-md px-2 text-[var(--text-muted)] hover:text-[var(--text)]"
                    >
                      Transparency
                    </Link>
                    <Link
                      href="/staking-terms"
                      onClick={() => setDrawerOpen(false)}
                      className="flex min-h-[40px] items-center rounded-md px-2 text-[var(--text-muted)] hover:text-[var(--text)]"
                    >
                      Terms & Risk
                    </Link>
                  </div>
                ) : null}
              </div>

              <div className="my-2 border-t border-[var(--border)]" />

              <Link
                href="/assets"
                onClick={() => setDrawerOpen(false)}
                className="flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2.5 font-medium hover:bg-[var(--panel-hover)]"
              >
                <Layers className="h-4 w-4 text-[var(--text-muted)]" />
                <span>Assets</span>
              </Link>
              <Link
                href="/transactions"
                onClick={() => setDrawerOpen(false)}
                className="flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2.5 font-medium hover:bg-[var(--panel-hover)]"
              >
                <Coins className="h-4 w-4 text-[var(--text-muted)]" />
                <span>Orders / History</span>
              </Link>
              <Link
                href="/wallets"
                onClick={() => setDrawerOpen(false)}
                className="flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2.5 font-medium hover:bg-[var(--panel-hover)]"
              >
                <Wallet className="h-4 w-4 text-[var(--text-muted)]" />
                <span>Connected Wallets</span>
              </Link>
              <Link
                href="/help"
                onClick={() => setDrawerOpen(false)}
                className="flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2.5 font-medium hover:bg-[var(--panel-hover)]"
              >
                <HelpCircle className="h-4 w-4 text-[var(--text-muted)]" />
                <span>Settings & FAQ</span>
              </Link>

              <div className="my-2 border-t border-[var(--border)]" />

              {/* Theme & Language */}
              <div className="flex items-center justify-between rounded-lg px-3 py-2">
                <span className="text-xs font-medium text-[var(--text-muted)]">Appearance</span>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="inline-flex min-h-[36px] items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-medium"
                >
                  {isDark ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                  <span>{isDark ? 'Dark' : 'Light'}</span>
                </button>
              </div>
              <div className="flex items-center justify-between rounded-lg px-3 py-2">
                <span className="text-xs font-medium text-[var(--text-muted)]">Language</span>
                <div className="flex rounded-md border border-[var(--border)] bg-[var(--bg)] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => void setLocale(SupportedLocale.EN)}
                    className={`rounded px-2.5 py-1 font-medium ${
                      locale === SupportedLocale.EN
                        ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    onClick={() => void setLocale(SupportedLocale.BN)}
                    className={`rounded px-2.5 py-1 font-medium ${
                      locale === SupportedLocale.BN
                        ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    BN
                  </button>
                </div>
              </div>
            </div>

            <div className="shrink-0 space-y-2 border-t border-[var(--border)] p-4">
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  if (account) {
                    router.push('/wallets');
                  } else {
                    openConnectWallet('login');
                  }
                }}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-[var(--primary)]/40 bg-[var(--primary)]/10 text-sm font-semibold text-[var(--primary)]"
              >
                <Wallet className="h-4 w-4 shrink-0" />
                <span className="truncate">
                  {account?.primaryWalletAddress
                    ? `${account.primaryWalletAddress.slice(0, 6)}...${account.primaryWalletAddress.slice(-4)}`
                    : 'Connect Wallet'}
                </span>
              </button>
              {account ? (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onLogout();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-[#F6465D]/40 bg-[#F6465D]/10 text-sm font-semibold text-[var(--danger)]"
                >
                  <LogOut className="h-4 w-4" />
                  <span>{t.nav.logout}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onLogin();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-[var(--primary)] text-sm font-semibold text-[var(--primary-text)]"
                >
                  <LogIn className="h-4 w-4" />
                  <span>{t.nav.loginWithExchange}</span>
                </button>
              )}
            </div>
          </aside>
        </div>
      ) : null}
    </>
  );
}
