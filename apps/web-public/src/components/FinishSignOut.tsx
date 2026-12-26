'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { finishSignOut, owedSignOut } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { FinishSignOut as HoldForSignOut } from '@myclash/ui/finish-sign-out';
import { getPublicApiUrl } from '@/lib/api-url';
import { isDisplayRoute } from '@/lib/display-routes';
import { forgetKept } from './me/schedule-copy';

/** Where a new login lands by itself, from a mailed link or from Google: the page removes the note. */
const NEW_LOGIN = ['/auth/signed-in', '/auth/oauth/callback'];

const isOwed = () => owedSignOut() !== null;
const finish = () => finishSignOut(getPublicApiUrl(), { forget: forgetKept });

/** Ends a sign-out made with no network before a page of this app works (`FinishSignOut` of `@myclash/ui`). */
export function FinishSignOut({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const path = usePathname();
  return (
    <HoldForSignOut
      path={path}
      isFree={NEW_LOGIN.includes(path) || isDisplayRoute(path)}
      isSignIn={path === '/login'}
      isOwed={isOwed}
      finish={finish}
      label={t('publicApp.personalShell.loggingOut')}
    >
      {children}
    </HoldForSignOut>
  );
}
