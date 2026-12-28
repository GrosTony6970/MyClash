'use client';

import { useRef, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { tournamentFormOf, type StartedFrom } from '../../_shared/tournament-form';
import type { TournamentFieldsValue } from '../../_shared/TournamentFields';

/** The form filled from another one. What makes the new Tournament itself stays as typed. */
function filledFrom(form: TournamentFieldsValue, from: TournamentFieldsValue) {
  const { name, slug, weapon, color } = form;
  return { ...from, name, slug, weapon, color };
}

/**
 * The Tournament the new one starts from. A pick reads it, then fills the form; `reading` holds the
 * step until then, or Next would make a Tournament from nothing. Two picks in a row: the first answer,
 * landing last, is dropped. The form as it was before the first pick comes back on "Nothing", and when a
 * pick cannot be read: the caps typed by hand are not lost.
 */
export function useStartFrom(
  form: TournamentFieldsValue | null,
  fill: (from: (form: TournamentFieldsValue) => TournamentFieldsValue) => void,
) {
  const { t } = useI18n();
  const toast = useToast();
  const [picked, setPicked] = useState<string | null>(null);
  const [source, setSource] = useState<StartedFrom | null>(null);
  const latest = useRef(0);
  const typed = useRef<TournamentFieldsValue | null>(null);

  function backToTyped() {
    const before = typed.current;
    typed.current = null;
    if (before) fill((now) => filledFrom(now, before));
  }

  async function pick(id: string | null) {
    const asked = ++latest.current;
    setPicked(id);
    setSource(null);
    if (!id) return backToTyped();
    typed.current ??= form;
    const path = `/api/v1/tournaments/${id}`;
    const r = await apiRequest<Record<string, unknown>>(getPublicApiUrl(), path);
    if (asked !== latest.current) return;
    if (!r.ok) {
      setPicked(null);
      const message = failureMessage(r, t, t('organizer.tournaments.startFrom.pickUnread'));
      if (message) toast.error(message);
      return backToTyped();
    }
    const { form: from } = tournamentFormOf(r.data);
    setSource({ id, kind: from.entrantKind, ownCards: r.data['penalty_ruleset_id'] != null });
    fill((now) => filledFrom(now, from));
  }

  const list = { value: picked, source, onPick: (id: string | null) => void pick(id) };
  return { source, reading: picked !== null && source === null, list };
}
