'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Coins,
  Compass,
  Gift,
  HelpCircle,
  Layers,
  LayoutDashboard,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useApp } from '@/components/Providers';

export function DashboardSidebar() {
  const pathname = usePathname();
  const { t } = useApp();
  // 'auto' collapses to icon-only on md (768px-1023px) and expands on lg (1024px+);
  // users on tablet or desktop can explicitly toggle either state.
  const [sidebarMode, setSidebarMode] = useState<'auto' | 'expanded' | 'collapsed'>('auto');

  const items = [
    { href: '/dashboard', label: t.nav.dashboard, icon: LayoutDashboard },
    { href: '/assets', label: 'Assets', icon: Coins },
    { href: '/explore', label: t.nav.explore, icon: Compass },
    { href: '/staking', label: t.nav.myStaking, icon: Layers },
    { href: '/rewards', label: t.nav.rewards, icon: Gift },
    { href: '/transactions', label: t.nav.transactions, icon: ArrowLeftRight },
    { href: '/wallets', label: 'Connected Wallets', icon: Wallet },
    { href: '/transparency', label: 'Transparency', icon: ShieldCheck },
    { href: '/help', label: t.nav.helpSettings, icon: HelpCircle },
  ];

  const widthClass =
    sidebarMode === 'expanded'
      ? 'w-56 lg:w-64'
      : sidebarMode === 'collapsed'
        ? 'w-16'
        : 'md:w-16 lg:w-64';

  const labelClass =
    sidebarMode === 'expanded'
      ? 'inline truncate'
      : sidebarMode === 'collapsed'
        ? 'sr-only'
        : 'hidden lg:inline truncate';

  const itemAlignClass =
    sidebarMode === 'expanded'
      ? 'justify-start'
      : sidebarMode === 'collapsed'
        ? 'justify-center px-0'
        : 'md:justify-center lg:justify-start';

  const footerClass =
    sidebarMode === 'expanded'
      ? 'block'
      : sidebarMode === 'collapsed'
        ? 'hidden'
        : 'hidden lg:block';

  function handleToggle() {
    setSidebarMode((prev) => {
      if (prev === 'auto') {
        const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
        return isDesktop ? 'collapsed' : 'expanded';
      }
      return prev === 'expanded' ? 'collapsed' : 'expanded';
    });
  }

  return (
    <aside
      aria-label="Account Sidebar"
      className={`hidden md:flex shrink-0 h-full flex-col overflow-y-auto border-r border-[var(--border)] bg-[var(--panel)] z-30 transition-[width] duration-200 ${widthClass}`}
    >
      <div className="flex items-center justify-end border-b border-[var(--border)] px-3 py-2">
        <button
          type="button"
          onClick={handleToggle}
          aria-label={sidebarMode === 'collapsed' ? 'Expand sidebar' : 'Toggle sidebar width'}
          className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--panel-hover)] hover:text-[var(--text)]"
        >
          {sidebarMode === 'collapsed' ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4 lg:block" />
          )}
        </button>
      </div>

      <nav className="flex-1 space-y-1 p-2.5">
        {items.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              title={item.label}
              aria-label={item.label}
              className={`group relative flex min-h-[44px] items-center gap-3 rounded-lg border-l-2 px-3 py-2.5 text-sm font-medium transition ${
                active
                  ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)] font-semibold'
                  : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--panel-hover)] hover:text-[var(--text)]'
              } ${itemAlignClass}`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className={labelClass}>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div
        className={`border-t border-[var(--border)] p-3 text-[11px] text-[var(--text-muted)] ${footerClass}`}
      >
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <Link href="/security" className="hover:text-[var(--primary)]">
            Security
          </Link>
          <Link href="/staking-terms" className="hover:text-[var(--primary)]">
            Terms
          </Link>
          <Link href="/risk-disclosure" className="hover:text-[var(--primary)]">
            Risks
          </Link>
        </div>
      </div>
    </aside>
  );
}
