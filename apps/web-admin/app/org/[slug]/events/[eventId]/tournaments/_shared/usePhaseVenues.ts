'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';

const apiUrl = getPublicApiUrl();

export interface VenueOption {
  id: string;
  name: string;
}

/** The phases a Tournament gives a venue to. Finals run with the bracket and share its venue. */
export type PhaseVenueKind = 'pool' | 'swiss' | 'bracket';

/** The venue picked for each phase; `''` is none. */
export type PhaseVenues = Record<PhaseVenueKind, string>;

const NONE: PhaseVenues = { pool: '', swiss: '', bracket: '' };

type Status = 'loading' | 'failed' | 'ready';

type StoredVenue = { id?: string } | null;
/** The API's answer: one venue per pool round that has one (0314), Swiss and bracket. */
interface StoredPhaseVenues {
  pools?: Array<{ round: number; venue: StoredVenue }>;
  swiss?: StoredVenue;
  bracket?: StoredVenue;
}

/** The Event's venues that host bouts, and the venue each phase has; null when either read fails. */
async function readPhaseVenues(tournamentId: string, eventId: string) {
  const [venues, stored] = await Promise.all([
    apiRequest<Array<Record<string, unknown>>>(apiUrl, `/api/v1/events/${eventId}/venues`),
    apiRequest<StoredPhaseVenues>(apiUrl, `/api/v1/tournaments/${tournamentId}/phase-venues`),
  ]);
  if (!venues.ok || !stored.ok) return null;
  return {
    venues: venues.data
      .filter((v) => v['hosts_tournament'] !== false)
      .map((v): VenueOption => ({ id: String(v['id']), name: String(v['name']) })),
    saved: {
      // Round 1's: the picks of the other rounds come with the format's rounds.
      pool: stored.data.pools?.find((pool) => pool.round === 1)?.venue?.id ?? '',
      swiss: stored.data.swiss?.id ?? '',
      bracket: stored.data.bracket?.id ?? '',
    },
  };
}

/**
 * The venue of each phase of a Tournament: the ONE read and the ONE save, for the settings Format
 * tab and the wizard's Format step. A save sends the three picks; it steers where new bouts are
 * scheduled and moves none.
 */
export function usePhaseVenues(tournamentId: string, eventId: string) {
  const { t } = useI18n();
  const toast = useToast();
  const { status, venues, picks, setPicks, saved, setSaved, reload } = usePhaseVenuesRead(
    tournamentId,
    eventId,
  );
  const [saving, setSaving] = useState(false);

  /** Sends the picks; whether they are stored now. */
  async function save(): Promise<boolean> {
    const sent = picks;
    setSaving(true);
    const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}/phase-venues`, {
      method: 'PUT',
      body: {
        pools: [{ round: 1, venueId: sent.pool || null }],
        swiss: sent.swiss || null,
        bracket: sent.bracket || null,
      },
    });
    setSaving(false);
    if (r.ok) setSaved(sent);
    else {
      const message = failureMessage(r, t, t('organizer.tournaments.venuesEditor.saveError'));
      if (message) toast.error(message);
    }
    return r.ok;
  }

  return {
    status,
    venues,
    picks,
    saved,
    dirty: (Object.keys(picks) as PhaseVenueKind[]).some((kind) => picks[kind] !== saved[kind]),
    saving,
    pick: (kind: PhaseVenueKind, id: string) => setPicks((now) => ({ ...now, [kind]: id })),
    save,
    reload,
  };
}

/**
 * The read half. One that fails shows no pick, so the save stays closed: a save from it would write
 * "none" over venues nobody saw. The race handled: a read that answers after a newer one started
 * (Retry) is dropped.
 */
function usePhaseVenuesRead(tournamentId: string, eventId: string) {
  const [status, setStatus] = useState<Status>('loading');
  const [venues, setVenues] = useState<VenueOption[]>([]);
  const [picks, setPicks] = useState(NONE);
  const [saved, setSaved] = useState(NONE);
  const latest = useRef(0);

  const read = useCallback(() => {
    const at = ++latest.current;
    void readPhaseVenues(tournamentId, eventId).then((answer) => {
      if (at !== latest.current) return;
      if (!answer) return setStatus('failed');
      setVenues(answer.venues);
      setPicks(answer.saved);
      setSaved(answer.saved);
      setStatus('ready');
    });
  }, [tournamentId, eventId]);
  useEffect(() => read(), [read]);
  const reload = () => {
    setStatus('loading');
    read();
  };
  return { status, venues, picks, setPicks, saved, setSaved, reload };
}

export type PhaseVenuesState = ReturnType<typeof usePhaseVenues>;
