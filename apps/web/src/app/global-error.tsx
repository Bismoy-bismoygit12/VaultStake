'use client';

import React, { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Root application error:', error?.digest ?? error?.message);
  }, [error]);

  return (
    <html lang="en" data-theme="dark">
      <body className="flex min-h-dvh items-center justify-center bg-[#0b0e11] px-4 text-[#eaecef]">
        <div className="w-full max-w-md rounded-2xl border border-[#2b3139] bg-[#181a20] p-6 text-center shadow-xl">
          <h1 className="text-lg font-bold">MyloraStake — Application Recovery</h1>
          <p className="mt-2 text-xs text-[#848e9c]">
            A root rendering error occurred. Click below to reload safely without losing session state.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="mt-5 inline-flex min-h-[40px] items-center justify-center rounded-lg bg-[#f0b90b] px-5 py-2 text-xs font-semibold text-[#181a20] transition hover:opacity-90"
          >
            Reload Application
          </button>
        </div>
      </body>
    </html>
  );
}
