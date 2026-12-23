'use client';

import type { Locale } from '@myclash/i18n/runtime';
import { usePathname } from 'next/navigation';
import { use, type ReactNode } from 'react';
import { I18nProvider } from './I18nProvider';
import { pageWords } from './loaded-words';

/**
 * Waits for the words of the page, then draws it (ruling 1085). It sits under the root layout, the
 * one place above every page, and reads the page from the address. On a first load the server's HTML,
 * which holds the words, stays on screen meanwhile; on a navigation, or a change of language, the
 * page the reader is on stays.
 *
 * Apart from `I18nProvider`, which the tests mount without a router.
 */
export function RouteWords({ locale, children }: { locale: Locale; children: ReactNode }) {
  use(pageWords(locale, usePathname()));
  return <I18nProvider locale={locale}>{children}</I18nProvider>;
}
