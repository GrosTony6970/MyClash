import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { InstallOfferCapture, ToastProvider } from '@myclash/ui';
import { I18nProvider } from '../src/i18n/I18nProvider';
import { getAppOrigin } from '@/lib/app-origin';
import { getServerT, resolveServerLocale } from '@myclash/next-i18n/server';
import { AppLegalFooter } from '../src/components/AppLegalFooter';
import { LegalUpdateBanner } from './_components/LegalUpdateBanner';
import { MaybeSiteHeader } from './_components/MaybeSiteHeader';
import { RuntimeBanner } from './_components/RuntimeBanner';
import { SimulatedTimeBadge } from './_components/SimulatedTimeBadge';
import { siteTitleRule } from '@/lib/page-metadata';
import { servedCommit } from '@/lib/served-commit';
import { FinishSignOut } from '@/components/FinishSignOut';
import { KeptPageBanner } from '@/components/KeptPageBanner';
import { WorkerRegistration } from '@/components/WorkerRegistration';
import '../src/styles/globals.css';

// Tournament Manual aesthetic — same font stack as apps/web-admin.
// Fraunces (variable serif, page H1), Geist (body), JetBrains Mono (codes).
// The files are in the repo (packages/ui/src/fonts): a build needs no font server. The Google
// loader fetched them at every build, and a slow answer failed the build and the deploy.
// The Latin file is here; the other subsets are in packages/ui/src/fonts/subsets.css.
const fraunces = localFont({
  src: '../../../packages/ui/src/fonts/fraunces-latin-opsz-normal.woff2',
  // Variable font: the opsz axis gives optical sizing, and every weight is in the one file.
  weight: '100 900',
  variable: '--font-fraunces',
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
});

const geist = localFont({
  src: '../../../packages/ui/src/fonts/geist-latin-wght-normal.woff2',
  // The whole axis of the file: `font-black` and `font-light` draw at their own weight.
  weight: '100 900',
  variable: '--font-geist',
  display: 'swap',
});

const jetbrainsMono = localFont({
  src: '../../../packages/ui/src/fonts/jetbrains-mono-latin-wght-normal.woff2',
  weight: '100 800',
  variable: '--font-jetbrains',
  display: 'swap',
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  return {
    // Without this every relative canonical and OG image resolves against
    // localhost in the built output, so a crawler is handed URLs it cannot
    // fetch. It has to be set once, at the root, for the whole app.
    metadataBase: new URL(getAppOrigin()),
    title: await siteTitleRule(),
    description: t('metadata.publicDescription'),
    // What Android installs the app from (`InstallAppButton` in the footer asks).
    manifest: '/manifest.json',
    icons: {
      icon: '/brand/Logomini_nobackground.png',
      apple: '/brand/Logomini_nobackground.png',
    },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await resolveServerLocale();
  const t = await getServerT();
  return (
    <html
      lang={locale}
      className={`${fraunces.variable} ${geist.variable} ${jetbrainsMono.variable}`}
    >
      <body className="bg-background font-body text-foreground antialiased">
        <InstallOfferCapture />
        <WorkerRegistration version={servedCommit()} />
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-skip-link focus:px-4 focus:py-2 focus:bg-surface focus:text-foreground focus:rounded focus:shadow-lg focus:text-sm focus:font-semibold"
        >
          {t('navigation.skipToMainContent')}
        </a>
        <I18nProvider locale={locale}>
          <FinishSignOut>
            <ToastProvider>
              <RuntimeBanner />
              <LegalUpdateBanner />
              <MaybeSiteHeader />
              <KeptPageBanner />
              {children}
              <AppLegalFooter placement="page" />
              <SimulatedTimeBadge />
            </ToastProvider>
          </FinishSignOut>
        </I18nProvider>
      </body>
    </html>
  );
}
