'use client';

import { useRef, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { NEW_TOURNAMENT, tournamentFormOf, type StartedFrom } from '../../_shared/tournament-form';
import type { TournamentFieldsValue } from '../../_shared/TournamentFields';

/** The form filled from another Tournament. What makes the new one itself stays as typed. */
function filledFrom(form: TournamentFieldsValue, from: TournamentFieldsValue) {
  const { name, slug, weapon, color } = form;
  return { ...from, name, slug, weapon, color };
}

/**
 * The Tournament the new one starts from. A pick reads it, then fills the form; `reading` holds the
 * step until then, or Next would make a Tournament from nothing. Two picks in a row: the first answer,
 * landing last, is dropped.
 */
export function useStartFrom(
  fill: (from: (form: TournamentFieldsValue) => TournamentFieldsValue) => void,
) {
  const { t } = useI18n();
  const toast = useToast();
  const [picked, setPicked] = useState<string | null>(null);
  const [source, setSource] = useState<StartedFrom | null>(null);
  const latest = useRef(0);

  async function pick(id: string | null) {
    const asked = ++latest.current;
    setPicked(id);
    setSource(null);
    if (!id) return fill((form) => filledFrom(form, NEW_TOURNAMENT));
    const path = `/api/v1/tournaments/${id}`;
    const r = await apiRequest<Record<string, unknown>>(getPublicApiUrl(), path);
    if (asked !== latest.current) return;
    if (!r.ok) {
      setPicked(null);
      const message = failureMessage(r, t, t('organizer.tournaments.startFrom.pickUnread'));
      if (message) toast.error(message);
      return fill((form) => filledFrom(form, NEW_TOURNAMENT));
    }
    const { form: from } = tournamentFormOf(r.data);
    setSource({ id, kind: from.entrantKind });
    fill((form) => filledFrom(form, from));
  }

  return { picked, source, reading: picked !== null && source === null, pick };
}
