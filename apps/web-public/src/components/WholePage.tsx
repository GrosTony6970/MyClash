'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { keepThisPage } from '@/lib/kept-pages';

/**
 * The mark of a good page, for the pages the phone keeps (`KEPT` in `public/sw.js`): the worker keeps a page
 * only when its HTML holds it. So it is drawn with the real content, and only when none of the reads of the
 * page failed. A page drawn in the browser reads nothing on the server: its mark stands above its states.
 *
 * It also asks the worker to keep a page that did not come through it, as a tap's.
 */
export function WholePage() {
  const path = usePathname();
  useEffect(() => keepThisPage(path), [path]);
  return <span hidden data-whole-page="yes" />;
}
