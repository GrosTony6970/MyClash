'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { finishSignOut, owedSignOut } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { FinishSignOut as HoldForSignOut } from '@myclash/ui/finish-sign-out';
import { getPublicApiUrl } from '../lib/api-url';

/** Where a new login lands by itself, from Google: the page removes the note (`OAuthCallback`). */
const NEW_LOGIN = ['/auth/oauth/callback', '/signup/oauth/callback'];
/** Both draw the sign-in form (`AuthPage`). */
const SIGN_IN = ['/login', '/signup'];

const isOwed = () => owedSignOut() !== null;
const finish = () => finishSignOut(getPublicApiUrl());

/** Ends a sign-out made with no network before a page of this app works (`FinishSignOut` of `@myclash/ui`). */
export function FinishSignOut({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const path = usePathname();
  return (
    <HoldForSignOut
      path={path}
      // `/display/*` are the TV screens.
      isFree={NEW_LOGIN.includes(path) || path.startsWith('/display/')}
      isSignIn={SIGN_IN.includes(path)}
      isOwed={isOwed}
      finish={finish}
      label={t('common.loggingOut')}
    >
      {children}
    </HoldForSignOut>
  );
}
