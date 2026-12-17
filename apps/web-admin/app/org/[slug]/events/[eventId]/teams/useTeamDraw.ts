'use client';

import { useEffect, useRef, useState } from 'react';
import { apiRequest, type ApiResult } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import type { DrawCandidates, TeamDrawAnswer } from '@myclash/types/team-view';
import { getPublicApiUrl } from '@/lib/api-url';
import { moved, sentIds, type DrawForm } from './team-draw-form';
import { teamRefusal } from './team-refusal';

const apiUrl = getPublicApiUrl();
type Mode = DrawForm['mode'];

/**
 * "Draw teams"' list (slice 5), read for a weapon (null: the Tournament's), and read again when the
 * organiser picks another. THE RACE: a read for the last weapon can land after the read for the new
 * one; only the newest read's answer is kept.
 */
export function useDrawCandidates(tournamentId: string, weapon: string | null) {
  const [answer, setAnswer] = useState<ApiResult<DrawCandidates> | null>(null);
  const latest = useRef(0);
  useEffect(() => {
    const read = ++latest.current;
    const query = weapon === null ? '' : `?weapon=${encodeURIComponent(weapon)}`;
    const path = `/api/v1/tournaments/${tournamentId}/teams/draw-candidates${query}`;
    void apiRequest<DrawCandidates>(apiUrl, path).then((r) => {
      if (read === latest.current) setAnswer(r);
    });
  }, [tournamentId, weapon]);
  return answer;
}

interface Edited {
  for: DrawCandidates;
  order: string[];
  ticked: ReadonlySet<string>;
  byHand: boolean;
}

/**
 * The form as the organiser left it, for one list read. A new read starts it again from that list
 * (everyone ticked, in the order read), with no effect: the form is read from the list until the
 * organiser changes it. `movedByHand`: someone was moved in this read's order.
 */
export function useDrawForm(list: DrawCandidates | null) {
  const [edited, setEdited] = useState<Edited | null>(null);
  const [mode, setMode] = useState<Mode>('order');
  const own = list !== null && edited?.for === list ? edited : null;
  const order = own?.order ?? list?.people.map((person) => person.personId) ?? [];
  const ticked = own?.ticked ?? new Set(order);
  const change = (next: Partial<Pick<Edited, 'order' | 'ticked'>>, byHand: boolean) => {
    if (list === null) return;
    setEdited({
      for: list,
      order: next.order ?? order,
      ticked: next.ticked ?? ticked,
      byHand: byHand || own?.byHand === true,
    });
  };
  return {
    form: { order, ticked, mode } satisfies DrawForm,
    movedByHand: own?.byHand === true,
    setMode,
    move: (from: number, to: number) => change({ order: moved(order, from, to) }, true),
    tick: (personId: string, on: boolean) => {
      const next = new Set(ticked);
      if (on) next.add(personId);
      else next.delete(personId);
      change({ ticked: next }, false);
    },
  };
}

/** The draw's press: `useTeams().draw`, its answer, the team list read again after it. */
export type DrawPress = (body: {
  personIds: string[];
  mode: Mode;
}) => Promise<ApiResult<TeamDrawAnswer>>;

/**
 * One press at a time: `busy` while the draw waits for its answer; a refusal in the reader's words.
 * A taken draw hands its answer and the names of the people left out, in order, to `onDrawn`.
 */
export function useDrawPress(
  draw: DrawPress,
  onDrawn: (answer: TeamDrawAnswer, leftOut: string[]) => void,
  list: DrawCandidates | null,
  form: DrawForm,
) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  // A second click before the re-render still sees it.
  const pressing = useRef(false);
  async function send() {
    if (pressing.current || list === null) return;
    pressing.current = true;
    setBusy(true);
    setRefused(null);
    const r = await draw({ personIds: sentIds(form), mode: form.mode }).finally(() => {
      pressing.current = false;
      setBusy(false);
    });
    if (!r.ok) {
      setRefused(teamRefusal(r, t, t('organizer.teams.draw.error')));
      return;
    }
    const nameOf = new Map(list.people.map((person) => [person.personId, person.name]));
    // Every id sent, so every id left over, is one of the list's.
    onDrawn(
      r.data,
      r.data.leftOver.flatMap((personId) => nameOf.get(personId) ?? []),
    );
  }
  return { busy, refused, send };
}
