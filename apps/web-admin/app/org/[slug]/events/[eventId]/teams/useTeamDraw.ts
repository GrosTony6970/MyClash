'use client';

import { useEffect, useRef, useState } from 'react';
import { apiRequest, type ApiResult } from '@myclash/api-client';
import type { Locale } from '@myclash/i18n/runtime';
import { useI18n } from '@myclash/next-i18n/client';
import type { DrawCandidates, TeamDrawAnswer } from '@myclash/types/team-view';
import { getPublicApiUrl } from '@/lib/api-url';
import { moved, sentIds, type DrawForm } from './team-draw-form';
import { teamDrawRefusal } from './team-refusal';

const apiUrl = getPublicApiUrl();
type Mode = DrawForm['mode'];

/**
 * "Draw teams"' list (slice 5), read for a weapon (null: the Tournament's), and read again when the
 * organiser picks another or after a refused draw (`reload`: a Person may have joined a team
 * meanwhile). `reading` while the answer on screen is not the newest read's: "Draw" waits for it.
 * THE RACE: a read for the last weapon can land after the read for the new one; only the newest
 * read's answer is kept.
 */
export function useDrawCandidates(tournamentId: string, weapon: string | null) {
  const [reads, setReads] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; result: ApiResult<DrawCandidates> } | null>(
    null,
  );
  const latest = useRef(0);
  const key = `${weapon ?? ''}|${reads}`;
  useEffect(() => {
    const read = ++latest.current;
    const query = weapon === null ? '' : `?weapon=${encodeURIComponent(weapon)}`;
    const path = `/api/v1/tournaments/${tournamentId}/teams/draw-candidates${query}`;
    void apiRequest<DrawCandidates>(apiUrl, path).then((result) => {
      if (read === latest.current) setAnswer({ key: `${weapon ?? ''}|${reads}`, result });
    });
  }, [tournamentId, weapon, reads]);
  return {
    answer: answer?.result ?? null,
    reading: answer?.key !== key,
    reload: () => setReads((n) => n + 1),
  };
}

/** `edited` kept for the list read again: the ids still listed, in its order, then the new ones. */
function orderFor(edited: readonly string[], listed: readonly string[]): string[] {
  const still = new Set(listed);
  const kept = edited.filter((personId) => still.has(personId));
  const known = new Set(kept);
  return [...kept, ...listed.filter((personId) => !known.has(personId))];
}

/**
 * The form as the organiser left it. The order moved by hand holds for the list's weapon, and
 * survives a read of the same weapon again (a refused draw); a weapon picked starts the order again
 * from its list (`resetOrder`, asked first after a move). The ticks hold across every read: who is
 * unticked stays unticked. `movedByHand`: someone was moved in this weapon's order.
 */
export function useDrawForm(list: DrawCandidates | null) {
  const [edited, setEdited] = useState<{ weapon: string | null; order: string[] } | null>(null);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [mode, setMode] = useState<Mode>('order');
  const listed = list?.people.map((person) => person.personId) ?? [];
  const own = list !== null && edited !== null && edited.weapon === list.weapon ? edited : null;
  const order = own ? orderFor(own.order, listed) : listed;
  const ticked = new Set(order.filter((personId) => !unticked.has(personId)));
  return {
    form: { order, ticked, mode } satisfies DrawForm,
    movedByHand: own !== null,
    setMode,
    resetOrder: () => setEdited(null),
    move: (from: number, to: number) => {
      if (list !== null) setEdited({ weapon: list.weapon, order: moved(order, from, to) });
    },
    tick: (personId: string, on: boolean) =>
      setUnticked((last) => {
        const next = new Set(last);
        if (on) next.delete(personId);
        else next.add(personId);
        return next;
      }),
  };
}

/** The draw's press: `useTeams().draw`, its answer, the team list read again after it. */
export type DrawPress = (body: {
  personIds: string[];
  mode: Mode;
  locale: Locale;
}) => Promise<ApiResult<TeamDrawAnswer>>;

/**
 * One press at a time: `busy` while the draw waits for its answer. A refusal is said in the
 * reader's words, and `onRefused` reads the list again. A taken draw hands its answer and the
 * names of the people left out, in order, to `onDrawn`.
 */
export function useDrawPress(
  draw: DrawPress,
  on: {
    drawn: (answer: TeamDrawAnswer, leftOut: string[]) => void;
    refused: () => void;
  },
  list: DrawCandidates | null,
  form: DrawForm,
) {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  // A second click before the re-render still sees it.
  const pressing = useRef(false);
  async function send() {
    if (pressing.current || list === null) return;
    pressing.current = true;
    setBusy(true);
    setRefused(null);
    // The teams are named in the screen's language (ruling 1425).
    const r = await draw({ personIds: sentIds(form), mode: form.mode, locale }).finally(() => {
      pressing.current = false;
      setBusy(false);
    });
    if (!r.ok) {
      setRefused(teamDrawRefusal(r, t, t('organizer.teams.draw.error')));
      on.refused();
      return;
    }
    const nameOf = new Map(list.people.map((person) => [person.personId, person.name]));
    // Every id sent, so every id left over, is one of the list's.
    on.drawn(
      r.data,
      r.data.leftOver.flatMap((personId) => nameOf.get(personId) ?? []),
    );
  }
  return { busy, refused, send };
}
