'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { SupportedLocale } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { DashboardSidebar } from '@/components/layout/DashboardSidebar';
import { MobileBottomNav } from '@/components/layout/MobileBottomNav';
import { Navbar, type NotificationItem } from '@/components/layout/Navbar';
import { FloatingChatButton } from '@/components/ui/FloatingChatButton';
import { apiFetch, EXCHANGE_NAME } from '@/lib/api';

const SIDEBAR_ROUTE_PREFIXES = [
  '/dashboard',
  '/assets',
  '/portfolio',
  '/explore',
  '/staking',
  '/rewards',
  '/transactions',
  '/wallets',
  '/help',
  '/transparency',
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { account, t, locale, refreshAccount, lastSocketTick } = useApp();

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [maintenanceBanners, setMaintenanceBanners] = useState<
    Array<{ id: string; titleEn: string; titleBn: string; messageEn: string; messageBn: string }>
  >([]);

  const isAdminRoute = pathname.startsWith('/admin');
  const showSidebar = SIDEBAR_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  const isStakingHeroHome = pathname === '/';

  useEffect(() => {
    if (isAdminRoute) return;
    apiFetch<{
      maintenance: Array<{
        id: string;
        titleEn: string;
        titleBn: string;
        messageEn: string;
        messageBn: string;
      }>;
    }>('/cms/announcements')
      .then((res) => setMaintenanceBanners(res.maintenance ?? []))
      .catch(() => undefined);
  }, [isAdminRoute, lastSocketTick]);

  useEffect(() => {
    if (isAdminRoute || !account) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }
    apiFetch<{ items: NotificationItem[]; unreadCount: number }>('/notifications')
      .then((res) => {
        setNotifications(res.items);
        setUnreadCount(res.unreadCount);
      })
      .catch(() => undefined);
  }, [isAdminRoute, account, lastSocketTick]);

  async function handleLoginWithExchange() {
    try {
      const res = await apiFetch<{ redirectUrl: string }>('/auth/sso/login');
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      if (origin && res.redirectUrl.startsWith(origin)) {
        router.push(res.redirectUrl.slice(origin.length));
      } else {
        window.location.href = res.redirectUrl;
      }
    } catch {
      router.push('/sso-sandbox');
    }
  }

  async function handleLogout() {
    await apiFetch('/auth/logout', { method: 'POST' }).catch(() => undefined);
    await refreshAccount();
    router.push('/');
  }

  async function markNotificationRead(id: string) {
    await apiFetch(`/notifications/${id}/read`, { method: 'PATCH' }).catch(() => undefined);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    setUnreadCount((c) => Math.max(0, c - 1));
  }

  async function markAllNotificationsRead() {
    await apiFetch('/notifications/read-all', { method: 'POST' }).catch(() => undefined);
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadCount(0);
  }

  if (isAdminRoute) {
    return <>{children}</>;
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* Top Navbar (fixed at top, never scrolls) */}
      <Navbar
        notifications={notifications}
        unreadCount={unreadCount}
        onMarkRead={(id) => void markNotificationRead(id)}
        onMarkAllRead={() => void markAllNotificationsRead()}
        onLogin={() => void handleLoginWithExchange()}
        onLogout={() => void handleLogout()}
      />

      {/* Maintenance & Account Eligibility Banners */}
      {maintenanceBanners.length > 0 ? (
        <div className="shrink-0 border-b border-[#F0B90B]/30 bg-[#F0B90B]/10 px-4 py-2 text-xs text-[var(--primary)] sm:px-6">
          {maintenanceBanners.map((m) => (
            <div key={m.id} className="mx-auto flex max-w-7xl min-w-0 items-start gap-2 sm:items-center">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 sm:mt-0" />
              <span className="min-w-0 break-words">
                <strong>{locale === SupportedLocale.BN ? m.titleBn : m.titleEn}:</strong>{' '}
                {locale === SupportedLocale.BN ? m.messageBn : m.messageEn}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {account && !account.eligibleToStake ? (
        <div className="shrink-0 border-b border-[#F0B90B]/30 bg-[#F0B90B]/10 px-4 py-2 text-xs text-[var(--primary)] sm:px-6">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2 sm:items-center">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 sm:mt-0" />
              <span className="min-w-0 break-words">
                {account.kycStatus !== 'VERIFIED'
                  ? `KYC Status is ${account.kycStatus}. Explore assets freely; staking requires verified KYC on ${EXCHANGE_NAME}.`
                  : account.countryRestricted
                    ? `Staking is unavailable in your country (${account.countryCode}): ${account.countryRestrictionReason ?? ''}`
                    : account.accountStatus !== 'ACTIVE'
                      ? `Exchange account is ${account.accountStatus}. Existing positions remain visible.`
                      : account.restrictionReason ?? 'New staking is currently restricted on your account.'}
              </span>
            </div>
            <div className="flex gap-3">
              {account.kycStatus !== 'VERIFIED' ? (
                <a
                  href={account.exchangeLinks.kycUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold underline"
                >
                  Complete KYC
                </a>
              ) : null}
              <a
                href={account.exchangeLinks.supportUrl}
                target="_blank"
                rel="noreferrer"
                className="font-semibold underline"
              >
                Support
              </a>
            </div>
          </div>
        </div>
      ) : null}

      {/* Main Flex Body: Fixed Sidebar + Independently Scrollable Content */}
      <div className="flex flex-1 min-h-0">
        {showSidebar ? <DashboardSidebar /> : null}

        <main
          className="flex-1 min-w-0 overflow-y-auto overflow-x-clip pb-[calc(9.5rem+env(safe-area-inset-bottom))] md:pb-20"
        >
          <div
            className={
              isStakingHeroHome
                ? 'min-h-full w-full flex flex-col'
                : 'mx-auto flex min-h-full w-full max-w-7xl flex-col px-3 py-4 sm:px-4 sm:py-5 md:px-6 lg:px-8'
            }
          >
            <div className="min-w-0 flex-1">{children}</div>

            {/* Footer */}
            <footer
              className={
                isStakingHeroHome
                  ? 'mt-10 border-t border-[var(--border)] bg-[var(--panel)] px-4 py-4 text-xs text-[var(--text-muted)] md:px-6 lg:px-8'
                  : 'mt-10 rounded-xl border border-[var(--border)] bg-[var(--panel)] px-4 py-4 text-xs text-[var(--text-muted)] sm:px-6'
              }
            >
              <div className="mx-auto flex max-w-7xl flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <p className="text-[11px] text-[var(--primary)]">{t.common.antiPhishingWarning}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-2 text-[11px]">
                  <Link href="/about" className="hover:text-[var(--text)]">
                    About
                  </Link>
                  <Link href="/how-staking-works" className="hover:text-[var(--text)]">
                    How Staking Works
                  </Link>
                  <Link href="/supported-assets" className="hover:text-[var(--text)]">
                    Supported Assets
                  </Link>
                  <Link href="/security" className="hover:text-[var(--text)]">
                    Security
                  </Link>
                  <Link href="/transparency" className="hover:text-[var(--text)]">
                    Transparency
                  </Link>
                  <Link href="/staking-terms" className="hover:text-[var(--text)]">
                    Terms
                  </Link>
                  <Link href="/risk-disclosure" className="hover:text-[var(--text)]">
                    Risk Disclosure
                  </Link>
                  <Link href="/privacy-policy" className="hover:text-[var(--text)]">
                    Privacy
                  </Link>
                </div>
              </div>
            </footer>
          </div>
        </main>
      </div>

      <MobileBottomNav />
      <FloatingChatButton hasBottomNav />
    </div>
  );
}
