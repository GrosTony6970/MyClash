'use client';

import { useEffect, useState } from 'react';
import { fetchMe } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { SCHEDULE_READ_LIMIT_MS } from './watch-schedule';
import type { UnknownCaller } from './workshop-booking';

/**
 * Who the person is when the server gives no schedule because it knows nobody here: a visitor, or an
 * account with no row at this Event, for which "sign in" would be false. Asked each time the server says
 * so; null until the answer. An answer that does not come is `failed`, never "a visitor": an account told
 * to sign in would find itself signed in. (The booking door asks `unknownCaller`, whose notice holds both
 * ways out.)
 */
export function useUnknownCaller(signedOut: boolean): UnknownCaller | 'failed' | null {
  const [unknown, setUnknown] = useState<UnknownCaller | 'failed' | null>(null);
  useEffect(() => {
    if (!signedOut) return;
    let left = false;
    const controller = new AbortController();
    const limit = setTimeout(() => controller.abort(), SCHEDULE_READ_LIMIT_MS);
    void fetchMe(getPublicApiUrl(), { signal: controller.signal }).then((me) => {
      clearTimeout(limit);
      if (left) return;
      if (!me.ok) setUnknown('failed');
      else setUnknown(me.data.type === 'claimed' ? 'account' : 'visitor');
    });
    return () => {
      left = true;
      clearTimeout(limit);
      controller.abort();
      // The next person of this phone is not the last one.
      setUnknown(null);
    };
  }, [signedOut]);
  return unknown;
}
