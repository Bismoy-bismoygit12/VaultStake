'use client';

import React, { useEffect, useState } from 'react';
import { BookOpen, ExternalLink, Sliders } from 'lucide-react';
import { SupportedLocale, ThemePreference } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Chip } from '@/components/ui/Chip';
import { EmptyState } from '@/components/ui/EmptyState';
import { OnboardingModal } from '@/components/ui/OnboardingModal';
import { SearchInput } from '@/components/ui/SearchInput';
import { apiFetch, EXCHANGE_NAME } from '@/lib/api';

interface HelpArticle {
  id: string;
  slug: string;
  category: string;
  titleEn: string;
  titleBn: string;
  summaryEn: string;
  summaryBn: string;
  contentEn: string;
  contentBn: string;
}

interface FaqItem {
  id: string;
  category: string;
  questionEn: string;
  questionBn: string;
  answerEn: string;
  answerBn: string;
}

export default function HelpAndSettingsPage() {
  const { account, locale, setLocale, theme, setTheme, t } = useApp();
  const [articles, setArticles] = useState<HelpArticle[]>([]);
  const [faqs, setFaqs] = useState<FaqItem[]>([]);
  const [faqQuery, setFaqQuery] = useState('');
  const [debouncedFaqQuery, setDebouncedFaqQuery] = useState('');
  const [selectedArticle, setSelectedArticle] = useState<HelpArticle | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);

  const [rewardFrequency, setRewardFrequency] = useState<'INDIVIDUAL' | 'WEEKLY'>('INDIVIDUAL');
  const [promotionalEnabled, setPromotionalEnabled] = useState(false);
  const [informationalEnabled, setInformationalEnabled] = useState(true);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<HelpArticle[]>('/cms/help')
      .then((list) => {
        setArticles(list);
        if (list[0]) setSelectedArticle(list[0]);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const q = debouncedFaqQuery.trim() ? `?q=${encodeURIComponent(debouncedFaqQuery.trim())}` : '';
    apiFetch<FaqItem[]>(`/cms/faq${q}`)
      .then(setFaqs)
      .catch(() => undefined);
  }, [debouncedFaqQuery]);

  useEffect(() => {
    if (!account) return;
    apiFetch<{
      preferences: {
        rewardFrequency: 'INDIVIDUAL' | 'WEEKLY';
        promotionalEnabled: boolean;
        informationalEnabled: boolean;
      };
    }>('/notifications')
      .then((res) => {
        setRewardFrequency(res.preferences.rewardFrequency);
        setPromotionalEnabled(res.preferences.promotionalEnabled);
        setInformationalEnabled(res.preferences.informationalEnabled);
      })
      .catch(() => undefined);
  }, [account]);

  async function saveNotifPrefs() {
    try {
      await apiFetch('/notifications/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          rewardFrequency,
          promotionalEnabled,
          informationalEnabled,
        }),
      });
      setSavedMsg('Notification preferences updated.');
      setTimeout(() => setSavedMsg(null), 2500);
    } catch {
      setSavedMsg('Sign in required to save notification preferences.');
      setTimeout(() => setSavedMsg(null), 2500);
    }
  }

  const isBn = locale === SupportedLocale.BN;

  return (
    <div className="space-y-6">
      <OnboardingModal open={showOnboarding} onClose={() => setShowOnboarding(false)} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text)] sm:text-3xl">
            {t.nav.helpSettings}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Beginner guides, FAQs, appearance & language settings, and {EXCHANGE_NAME} support.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setShowOnboarding(true)}>
            Reopen Quick Guide
          </Button>
          <a
            href={
              account?.exchangeLinks.supportUrl ??
              'https://exchange.example.com/support/tickets/new?category=staking'
            }
            target="_blank"
            rel="noreferrer"
          >
            <Button variant="primary" size="sm">
              <span>Contact Support</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          </a>
        </div>
      </div>

      {/* Settings: Theme, Language & Notifications */}
      <Card className="p-5">
        <div className="mb-4 flex items-center gap-2">
          <Sliders className="h-4 w-4 text-[var(--primary)]" />
          <h2 className="text-sm font-semibold text-[var(--text)]">Preferences & Notifications</h2>
        </div>

        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          <div>
            <p className="mb-2 text-xs font-medium text-[var(--text-muted)]">Appearance</p>
            <div className="flex flex-wrap gap-2">
              {([ThemePreference.DARK, ThemePreference.LIGHT, ThemePreference.SYSTEM] as const).map(
                (th) => (
                  <Chip
                    key={th}
                    active={theme === th}
                    onClick={() => void setTheme(th)}
                    className="capitalize"
                  >
                    {th}
                  </Chip>
                )
              )}
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium text-[var(--text-muted)]">Language</p>
            <div className="flex flex-wrap gap-2">
              <Chip
                active={locale === SupportedLocale.EN}
                onClick={() => void setLocale(SupportedLocale.EN)}
              >
                English
              </Chip>
              <Chip
                active={locale === SupportedLocale.BN}
                onClick={() => void setLocale(SupportedLocale.BN)}
              >
                বাংলা (Bengali)
              </Chip>
            </div>
          </div>

          {account ? (
            <div className="space-y-2.5 text-xs">
              <p className="font-medium text-[var(--text-muted)]">Notification Controls</p>
              <select
                value={rewardFrequency}
                onChange={(e) =>
                  setRewardFrequency(e.target.value as 'INDIVIDUAL' | 'WEEKLY')
                }
                className="min-h-[40px] w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
              >
                <option value="INDIVIDUAL">Individual Reward Alerts</option>
                <option value="WEEKLY">Weekly Reward Summary</option>
              </select>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={informationalEnabled}
                  onChange={(e) => setInformationalEnabled(e.target.checked)}
                  className="h-4 w-4 accent-[var(--primary)]"
                />
                <span>Informational & network notices</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={promotionalEnabled}
                  onChange={(e) => setPromotionalEnabled(e.target.checked)}
                  className="h-4 w-4 accent-[var(--primary)]"
                />
                <span>Promotional announcements</span>
              </label>
              <p className="text-[10px] text-[var(--text-muted)]">
                Security-critical & fund notifications cannot be disabled.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="primary" size="sm" onClick={() => void saveNotifPrefs()}>
                  Save Settings
                </Button>
                {savedMsg ? (
                  <span className="text-[11px] font-medium text-[var(--success)]">{savedMsg}</span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      {/* Help Center Articles */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="min-w-0 p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[var(--primary)]" />
            <h2 className="text-sm font-semibold">Help Articles</h2>
          </div>
          <div className="space-y-1.5">
            {articles.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setSelectedArticle(a)}
                className={`min-h-[40px] w-full rounded-md px-3 py-2 text-left text-xs font-medium transition ${
                  selectedArticle?.id === a.id
                    ? 'bg-[var(--primary)] text-[var(--primary-text)] font-semibold'
                    : 'bg-[var(--bg)] text-[var(--text)] hover:bg-[var(--panel-hover)]'
                }`}
              >
                {isBn ? a.titleBn : a.titleEn}
              </button>
            ))}
          </div>
        </Card>

        <Card className="min-w-0 p-4 sm:p-5 lg:col-span-2">
          {selectedArticle ? (
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--primary)]">
                {selectedArticle.category}
              </span>
              <h3 className="mt-1 break-words text-lg font-bold text-[var(--text)]">
                {isBn ? selectedArticle.titleBn : selectedArticle.titleEn}
              </h3>
              <p className="mt-1 break-words text-xs text-[var(--text-muted)]">
                {isBn ? selectedArticle.summaryBn : selectedArticle.summaryEn}
              </p>
              <div className="mt-4 break-words rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4 text-sm leading-relaxed text-[var(--text)]">
                {isBn ? selectedArticle.contentBn : selectedArticle.contentEn}
              </div>
            </div>
          ) : (
            <EmptyState title="Select a help article to read." />
          )}
        </Card>
      </div>

      {/* Searchable FAQ */}
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Frequently Asked Questions</h2>
          <div className="w-full sm:w-72">
            <SearchInput
              value={faqQuery}
              onChange={setFaqQuery}
              onDebouncedChange={setDebouncedFaqQuery}
              placeholder="Search FAQs..."
            />
          </div>
        </div>

        {faqs.length === 0 ? (
          <EmptyState title="No FAQs matched your query." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {faqs.map((faq) => (
              <div
                key={faq.id}
                className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4 text-xs"
              >
                <p className="break-words font-semibold text-[var(--text)]">
                  {isBn ? faq.questionBn : faq.questionEn}
                </p>
                <p className="mt-1.5 break-words leading-relaxed text-[var(--text-muted)]">
                  {isBn ? faq.answerBn : faq.answerEn}
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
