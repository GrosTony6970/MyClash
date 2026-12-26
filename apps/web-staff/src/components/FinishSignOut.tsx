'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { FinishSignOut as HoldForSignOut } from '@myclash/ui/finish-sign-out';
import { finishAtTheDoor, isAtThePiste, isOwedHere } from '../lib/finish-sign-out';

/** Ends a sign-out made with no network at the doors of this app, never at a piste (`lib/finish-sign-out.ts`). */
export function FinishSignOut({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const path = usePathname();
  return (
    <HoldForSignOut
      path={path}
      isFree={isAtThePiste(path)}
      // No door here waits for a server that fails, so the sign-in is a door like the others.
      isSignIn={false}
      isOwed={isOwedHere}
      finish={finishAtTheDoor}
      label={t('common.loggingOut')}
    >
      {children}
    </HoldForSignOut>
  );
}
