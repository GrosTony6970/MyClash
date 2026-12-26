'use client';

import { useEffect, useState } from 'react';
import { getPublicApiUrl } from '@/lib/api-url';
import { unknownCaller, type UnknownCaller } from './workshop-booking';

/**
 * Who the person is when the server gives no schedule because it knows nobody here: a visitor, or an
 * account with no row at this Event, for which "sign in" would be false. Asked once it has said so;
 * null until then.
 */
export function useUnknownCaller(signedOut: boolean): UnknownCaller | null {
  const [unknown, setUnknown] = useState<UnknownCaller | null>(null);
  useEffect(() => {
    if (!signedOut) return;
    let left = false;
    void unknownCaller(getPublicApiUrl()).then((who) => {
      if (!left) setUnknown(who);
    });
    return () => {
      left = true;
    };
  }, [signedOut]);
  return unknown;
}
