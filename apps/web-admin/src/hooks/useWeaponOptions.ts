'use client';

import { fetchRenewingLogin } from '@myclash/api-client';
import { useEffect, useState } from 'react';
import { getPublicApiUrl } from '../lib/api-url';

const apiUrl = getPublicApiUrl();

interface WeaponCatalogEntry {
  id: string;
  slug: string;
  name: string;
  active: boolean;
}

/**
 * Fetches the active shared weapon catalog once (GET /api/v1/weapons?active=true)
 * and returns the display names, sorted by the API (alphabetical). Powers the
 * strict weapon dropdowns on the tournament wizard/settings and the workshop
 * editor — the single source of truth curated at /admin/weapons.
 *
 * `failed`: the list did not come, and a picker that offers only "None" must
 * say so. Setting state happens inside the async callback (not synchronously in
 * the effect body) to satisfy the `react-hooks/set-state-in-effect` lint.
 */
export function useWeaponCatalog(): { options: string[]; failed: boolean; retry: () => void } {
  const [options, setOptions] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const res = await fetchRenewingLogin(apiUrl, '/api/v1/weapons?active=true', {
          credentials: 'include',
        });
        const rows = res.ok ? ((await res.json()) as WeaponCatalogEntry[]) : null;
        if (cancelled) return;
        if (rows) setOptions(rows.map((r) => r.name));
        setFailed(rows === null);
      } catch {
        if (!cancelled) setFailed(true);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return { options, failed, retry: () => setAttempt((n) => n + 1) };
}

/** The names alone, for a place where the list only suggests: a free text box, a prefill. */
export const useWeaponOptions = (): string[] => useWeaponCatalog().options;
