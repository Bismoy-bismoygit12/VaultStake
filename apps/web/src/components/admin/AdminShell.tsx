'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  BarChart3,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coins,
  Cpu,
  FileText,
  Globe,
  HelpCircle,
  Home,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Link2,
  Lock,
  LogOut,
  Mail,
  Menu,
  Moon,
  Network,
  Newspaper,
  Scale,
  Settings,
  Shield,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { ThemePreference } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { useAdmin } from './AdminContext';

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { admin, loading, logout } = useAdmin();
  const { theme, setTheme } = useApp();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [usersOpen, setUsersOpen] = useState(pathname.startsWith('/admin/users'));
  const [cmsOpen, setCmsOpen] = useState(pathname.startsWith('/admin/cms'));

  const isDark = theme !== ThemePreference.LIGHT;

  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setCollapsed(true);
    }
  }, []);

  useEffect(() => {
    function onEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') setMobileOpen(false);
    }
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, []);

  if (pathname === '/admin/login' || pathname === '/admin/forgot-password') {
    return (
      <div className="min-h-dvh bg-[var(--bg)] text-[var(--text)]">{children}</div>
    );
  }

  if (loading || !admin) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[var(--bg)] text-xs text-[var(--text-muted)]">
        Verifying MyloraStake administrator session...
      </div>
    );
  }

  const navLinkClass = (active: boolean, mobile = false) =>
    `flex min-h-[40px] items-center gap-2.5 rounded-lg border-l-2 py-2 text-xs font-medium transition ${
      collapsed && !mobile ? 'justify-center px-0' : 'px-3'
    } ${
      active
        ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)] font-semibold'
        : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--panel-hover)] hover:text-[var(--text)]'
    }`;

  const renderNav = (mobile = false) => (
    <nav className="flex-1 space-y-1 overflow-y-auto p-3">
      {/* 1. Dashboard */}
      <Link
        href="/admin"
        title="Dashboard"
        aria-label="Dashboard"
        onClick={() => mobile && setMobileOpen(false)}
        className={navLinkClass(pathname === '/admin', mobile)}
      >
        <LayoutDashboard className="h-4 w-4 shrink-0" />
        {!collapsed || mobile ? <span>Dashboard</span> : null}
      </Link>

      {/* 2. User Management */}
      <div>
        <button
          type="button"
          title="User Management"
          aria-label="User Management"
          onClick={() => setUsersOpen((v) => !v)}
          className={`flex min-h-[40px] w-full items-center rounded-lg py-2 text-xs font-medium transition ${
            collapsed && !mobile ? 'justify-center px-0' : 'justify-between px-3'
          } ${
            pathname.startsWith('/admin/users')
              ? 'text-[var(--primary)]'
              : 'text-[var(--text-muted)] hover:bg-[var(--panel-hover)] hover:text-[var(--text)]'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <Users className="h-4 w-4 shrink-0" />
            {!collapsed || mobile ? <span>User Management</span> : null}
          </span>
          {!collapsed || mobile ? (
            <ChevronDown className={`h-3.5 w-3.5 transition ${usersOpen ? 'rotate-180' : ''}`} />
          ) : null}
        </button>
        {usersOpen && (!collapsed || mobile) ? (
          <div className="ml-5 mt-1 space-y-0.5 border-l border-[var(--border)] pl-2.5">
            {[
              { href: '/admin/users', label: 'All Users' },
              { href: '/admin/users?accountStatus=ACTIVE', label: 'Active Users' },
              { href: '/admin/users?accountStatus=SUSPENDED', label: 'Suspended Users' },
              { href: '/admin/users?kycStatus=PENDING', label: 'Verification Review' },
            ].map((sub) => (
              <Link
                key={sub.label}
                href={sub.href}
                onClick={() => mobile && setMobileOpen(false)}
                className="block rounded-md px-2.5 py-2 text-[11px] text-[var(--text-muted)] hover:bg-[var(--panel-hover)] hover:text-[var(--text)]"
              >
                {sub.label}
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      {/* 3. CMS */}
      <div>
        <button
          type="button"
          title="CMS"
          aria-label="CMS"
          onClick={() => setCmsOpen((v) => !v)}
          className={`flex min-h-[40px] w-full items-center rounded-lg py-2 text-xs font-medium transition ${
            collapsed && !mobile ? 'justify-center px-0' : 'justify-between px-3'
          } ${
            pathname.startsWith('/admin/cms')
              ? 'text-[var(--primary)]'
              : 'text-[var(--text-muted)] hover:bg-[var(--panel-hover)] hover:text-[var(--text)]'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <FileText className="h-4 w-4 shrink-0" />
            {!collapsed || mobile ? <span>CMS</span> : null}
          </span>
          {!collapsed || mobile ? (
            <ChevronDown className={`h-3.5 w-3.5 transition ${cmsOpen ? 'rotate-180' : ''}`} />
          ) : null}
        </button>
        {cmsOpen && (!collapsed || mobile) ? (
          <div className="ml-5 mt-1 space-y-0.5 border-l border-[var(--border)] pl-2.5">
            {[
              { href: '/admin/cms/homepage', label: 'Homepage', icon: Home },
              { href: '/admin/cms/pages', label: 'Pages', icon: FileText },
              { href: '/admin/cms/navigation', label: 'Navigation', icon: Link2 },
              { href: '/admin/cms/media', label: 'Media Library', icon: ImageIcon },
              { href: '/admin/cms/blog', label: 'Blog', icon: Newspaper },
              { href: '/admin/cms/announcements', label: 'Announcements', icon: Bell },
              { href: '/admin/cms/faqs', label: 'FAQs', icon: HelpCircle },
              { href: '/admin/cms/legal', label: 'Legal Pages', icon: Scale },
            ].map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => mobile && setMobileOpen(false)}
                  className={`flex items-center gap-2 rounded-md border-l-2 px-2.5 py-1.5 text-[11px] transition ${
                    active
                      ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)] font-semibold'
                      : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--panel-hover)] hover:text-[var(--text)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* 4. Support Center */}
      <Link
        href="/admin/support"
        title="Support Center"
        aria-label="Support Center"
        onClick={() => mobile && setMobileOpen(false)}
        className={navLinkClass(pathname.startsWith('/admin/support'), mobile)}
      >
        <LifeBuoy className="h-4 w-4 shrink-0" />
        {!collapsed || mobile ? <span>Support Center</span> : null}
      </Link>

      {/* 5. Notifications */}
      <Link
        href="/admin/notifications"
        title="Notifications"
        aria-label="Notifications"
        onClick={() => mobile && setMobileOpen(false)}
        className={navLinkClass(pathname.startsWith('/admin/notifications'), mobile)}
      >
        <Bell className="h-4 w-4 shrink-0" />
        {!collapsed || mobile ? <span>Notifications</span> : null}
      </Link>

      {/* 6. Analytics */}
      <Link
        href="/admin/analytics"
        title="Analytics"
        aria-label="Analytics"
        onClick={() => mobile && setMobileOpen(false)}
        className={navLinkClass(pathname.startsWith('/admin/analytics'), mobile)}
      >
        <BarChart3 className="h-4 w-4 shrink-0" />
        {!collapsed || mobile ? <span>Analytics</span> : null}
      </Link>

      {/* 7. Administrator Management */}
      <Link
        href="/admin/admins"
        title="Administrators"
        aria-label="Administrators"
        onClick={() => mobile && setMobileOpen(false)}
        className={navLinkClass(pathname.startsWith('/admin/admins'), mobile)}
      >
        <ShieldCheck className="h-4 w-4 shrink-0" />
        {!collapsed || mobile ? <span>Administrators</span> : null}
      </Link>

      {/* 8. Audit Logs */}
      <Link
        href="/admin/audit-logs"
        title="Audit Logs"
        aria-label="Audit Logs"
        onClick={() => mobile && setMobileOpen(false)}
        className={navLinkClass(pathname.startsWith('/admin/audit-logs'), mobile)}
      >
        <Activity className="h-4 w-4 shrink-0" />
        {!collapsed || mobile ? <span>Audit Logs</span> : null}
      </Link>

      {/* 9. General Settings */}
      <Link
        href="/admin/settings"
        title="General Settings"
        aria-label="General Settings"
        onClick={() => mobile && setMobileOpen(false)}
        className={navLinkClass(pathname === '/admin/settings', mobile)}
      >
        <Settings className="h-4 w-4 shrink-0" />
        {!collapsed || mobile ? <span>General Settings</span> : null}
      </Link>

      {/* 9b. Email Gateway Settings */}
      <Link
        href="/admin/settings/email"
        title="Email Gateway"
        aria-label="Email Gateway"
        onClick={() => mobile && setMobileOpen(false)}
        className={navLinkClass(pathname === '/admin/settings/email', mobile)}
      >
        <Mail className="h-4 w-4 shrink-0" />
        {!collapsed || mobile ? <span>Email Gateway</span> : null}
      </Link>

      {/* 10. Security Settings */}
      <Link
        href="/admin/settings/security"
        title="Security Settings"
        aria-label="Security Settings"
        onClick={() => mobile && setMobileOpen(false)}
        className={navLinkClass(pathname === '/admin/settings/security', mobile)}
      >
        <Lock className="h-4 w-4 shrink-0" />
        {!collapsed || mobile ? <span>Security Settings</span> : null}
      </Link>

      {/* Web3 Multi-Chain, Token, Pool & On-Chain Monitoring */}
      <div className="mt-3 space-y-1 border-t border-[var(--border)] pt-3">
        <Link
          href="/admin/blockchains"
          title="Blockchains"
          aria-label="Blockchains"
          onClick={() => mobile && setMobileOpen(false)}
          className={navLinkClass(pathname.startsWith('/admin/blockchains'), mobile)}
        >
          <Network className="h-4 w-4 shrink-0" />
          {!collapsed || mobile ? <span>Blockchains</span> : null}
        </Link>
        <Link
          href="/admin/tokens"
          title="Tokens"
          aria-label="Tokens"
          onClick={() => mobile && setMobileOpen(false)}
          className={navLinkClass(pathname.startsWith('/admin/tokens'), mobile)}
        >
          <Coins className="h-4 w-4 shrink-0" />
          {!collapsed || mobile ? <span>Tokens</span> : null}
        </Link>
        <Link
          href="/admin/staking-pools"
          title="Staking Pools"
          aria-label="Staking Pools"
          onClick={() => mobile && setMobileOpen(false)}
          className={navLinkClass(pathname.startsWith('/admin/staking-pools'), mobile)}
        >
          <Layers className="h-4 w-4 shrink-0" />
          {!collapsed || mobile ? <span>Staking Pools</span> : null}
        </Link>
        <Link
          href="/admin/transactions"
          title="Tx Monitoring"
          aria-label="Tx Monitoring"
          onClick={() => mobile && setMobileOpen(false)}
          className={navLinkClass(pathname.startsWith('/admin/transactions'), mobile)}
        >
          <Cpu className="h-4 w-4 shrink-0" />
          {!collapsed || mobile ? <span>Tx Monitoring</span> : null}
        </Link>
        <Link
          href="/admin/exchanges"
          title="Exchange APIs"
          aria-label="Exchange APIs"
          onClick={() => mobile && setMobileOpen(false)}
          className={navLinkClass(pathname.startsWith('/admin/exchanges'), mobile)}
        >
          <Globe className="h-4 w-4 shrink-0" />
          {!collapsed || mobile ? <span>Exchange APIs</span> : null}
        </Link>
        <Link
          href="/admin/staking-ops"
          title="Staking & Reconciliation"
          aria-label="Staking & Reconciliation"
          onClick={() => mobile && setMobileOpen(false)}
          className={navLinkClass(pathname.startsWith('/admin/staking-ops'), mobile)}
        >
          <Activity className="h-4 w-4 shrink-0" />
          {!collapsed || mobile ? <span>Staking & Reconciliation</span> : null}
        </Link>
      </div>
    </nav>
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* Fixed Top Navbar matching User UI (#000000 header + yellow badge) */}
      <header className="sticky top-0 z-50 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--header-bg)] px-3 safe-top sm:px-4 lg:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open admin menu"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[var(--text)] hover:bg-[var(--panel-hover)] md:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>

          <Link href="/admin" className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)] text-[var(--primary-text)]">
              <Shield className="h-4 w-4" />
            </span>
            <span className="truncate text-sm font-bold tracking-tight text-[var(--text)] sm:text-base">
              MyloraStake
            </span>
            <span className="hidden shrink-0 rounded border border-[#F0B90B]/30 bg-[#F0B90B]/15 px-2 py-0.5 text-[10px] font-bold text-[var(--primary)] sm:inline">
              {admin.role}
            </span>
          </Link>

          <span className="hidden max-w-[180px] truncate text-xs text-[var(--text-muted)] lg:inline xl:max-w-[260px]">
            {admin.email}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            aria-label="Toggle dark/light theme"
            onClick={() => void setTheme(isDark ? ThemePreference.LIGHT : ThemePreference.DARK)}
            className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--text)] hover:bg-[var(--panel-hover)]"
          >
            {isDark ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </button>

          <Link
            href="/"
            className="hidden rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--primary)] sm:inline-block"
          >
            User Site ↗
          </Link>

          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--panel)] px-3 py-1.5 text-xs font-medium text-[var(--danger)] hover:border-[var(--danger)]"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>

      {/* Main Flex Body: Fixed Sidebar + Independently Scrollable Content */}
      <div className="flex flex-1 min-h-0">
        <aside
          aria-label="Admin Sidebar"
          className={`hidden md:flex shrink-0 h-full flex-col overflow-y-auto border-r border-[var(--border)] bg-[var(--panel)] z-30 transition-[width] duration-200 ${
            collapsed ? 'w-16' : 'w-64'
          }`}
        >
          <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
            {!collapsed ? (
              <span className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Admin Console
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label="Toggle sidebar"
              className="ml-auto flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--panel-hover)] hover:text-[var(--text)]"
            >
              {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            </button>
          </div>
          {renderNav(false)}
        </aside>

        {/* Scrollable Content Container */}
        <main className="flex-1 min-w-0 overflow-y-auto overflow-x-clip">
          <div className="mx-auto w-full max-w-7xl px-3 py-4 sm:px-4 sm:py-5 md:px-6 lg:px-8">{children}</div>
        </main>
      </div>

      {/* Mobile Drawer (< md) */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-[60] flex md:hidden">
          <div className="fixed inset-0 bg-black/75" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-[var(--border)] bg-[var(--panel)] shadow-2xl safe-top safe-bottom">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border)] px-4">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--primary)] text-[var(--primary-text)]">
                  <Shield className="h-4 w-4" />
                </span>
                <span className="text-sm font-bold">MyloraStake Admin</span>
              </div>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setMobileOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderNav(true)}
          </aside>
        </div>
      ) : null}
    </div>
  );
}
