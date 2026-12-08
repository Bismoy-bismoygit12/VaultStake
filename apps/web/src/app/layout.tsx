import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/Providers';
import { AppShell } from '@/components/AppShell';
import { Web3Providers } from '@/components/wallet/Web3Providers';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: 'MyloraStake — Multi-Chain Crypto Staking Platform',
  description:
    'Multi-chain cryptocurrency staking platform with real wallet connectivity, live market feeds, transparent APY, and automated unbonding.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" className={inter.variable} suppressHydrationWarning>
      <body className="font-sans" suppressHydrationWarning>
        <Web3Providers>
          <Providers>
            <AppShell>{children}</AppShell>
          </Providers>
        </Web3Providers>
      </body>
    </html>
  );
}
