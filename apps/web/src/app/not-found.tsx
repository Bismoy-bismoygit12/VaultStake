import Link from 'next/link';

export default function NotFoundPage() {
  return (
    <div className="mx-auto flex min-h-[60dvh] w-full max-w-lg flex-col items-center justify-center px-4 py-12 text-center">
      <div className="w-full rounded-2xl border border-[var(--border)] bg-[var(--panel)] p-6 sm:p-8">
        <span className="inline-block rounded-full bg-[var(--chip)] px-3 py-1 text-xs font-semibold text-[var(--primary)]">
          404 · Page Not Found
        </span>
        <h1 className="mt-4 text-xl font-bold text-[var(--text)] sm:text-2xl">
          The requested page does not exist
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)] sm:text-sm">
          This route may have moved or been unpublished in the CMS. Explore active staking pools or return home.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/"
            className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-text)] transition hover:opacity-90"
          >
            Go to Home
          </Link>
          <Link
            href="/explore"
            className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-xs font-medium text-[var(--text)] transition hover:border-[var(--primary)]"
          >
            Explore Staking
          </Link>
        </div>
      </div>
    </div>
  );
}
