'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, type ApiFailure } from '@myclash/api-client';
import type { TeamRatingsRefreshAnswer } from '@myclash/types/team-view';
import { getPublicApiUrl } from '@/lib/api-url';
import {
  membersBody,
  membersChanged,
  teamTournamentOf,
  updateBody,
  type Team,
  type TeamForm,
  type TeamTournament,
} from './team-form';

const apiUrl = getPublicApiUrl();

/** A write's answer: done, or the refusal for the screen to word. */
export type TeamWrite = { ok: true } | { ok: false; failure: ApiFailure };

/**
 * A save's answer. A save refused after its members write was taken carries the team as that write
 * left it: the dialog compares its next save with it.
 */
export type TeamSave = TeamWrite | { ok: false; failure: ApiFailure; membersSaved: Team };

/** The Event's team Tournaments, in list order; null until the list lands. */
export function useTeamTournaments(eventId: string) {
  const [tournaments, setTournaments] = useState<TeamTournament[] | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const path = `/api/v1/events/${eventId}/tournaments`;
    void apiRequest<Array<Record<string, unknown>>>(apiUrl, path, {
      signal: controller.signal,
    }).then((r) => {
      if (r.ok) setTournaments(r.data.flatMap((row) => teamTournamentOf(row) ?? []));
      else setFailure(r);
    });
    return () => controller.abort();
  }, [eventId]);
  return { tournaments, failure };
}

/**
 * The teams of one team Tournament, read again after each write.
 *
 * It follows its Tournament (a page that switches Tournament in place, as the Pools page does):
 * the answer keeps the Tournament it was read for, and counts as not loaded while that differs
 * from the current one. A page that wants no read (no Tournament, an individual one) passes null.
 *
 * THE RACE: a read sent before a write can land after the read sent after it, and a read of the
 * last Tournament can land after a switch. Only the newest read's answer is kept (every reload,
 * and every switch, takes a new number), and an answer read for another Tournament is never shown
 * as this one's.
 */
export function useTeamList(tournamentId: string | null) {
  const [answer, setAnswer] = useState<{
    tournamentId: string;
    teams: Team[];
    failure: ApiFailure | null;
  } | null>(null);
  const latestRead = useRef(0);
  const reload = useCallback(async () => {
    const read = ++latestRead.current;
    if (tournamentId === null) return;
    const r = await apiRequest<Team[]>(apiUrl, `/api/v1/tournaments/${tournamentId}/teams`);
    if (read !== latestRead.current) return;
    setAnswer((last) => ({
      tournamentId,
      teams: r.ok ? r.data : last?.tournamentId === tournamentId ? last.teams : [],
      failure: r.ok ? null : r,
    }));
  }, [tournamentId]);
  useEffect(() => {
    void reload();
  }, [reload]);
  const current = answer !== null && answer.tournamentId === tournamentId ? answer : null;
  return {
    teams: current?.teams ?? [],
    loading: tournamentId !== null && current === null,
    loadFailure: current?.failure ?? null,
    /** True when the list of THIS Tournament was read and the read was taken. */
    loaded: current !== null && current.failure === null,
    reload,
  };
}

/**
 * Whether the screens that assign referees say "MyClash cannot check these Fighters" for a team
 * list (slice 1c-2a, calls 9 and 20): a team of the list is `unchecked`, OR the list is not loaded
 * or its read failed. Fail-visible: a note that goes quiet because the read failed is the bug.
 */
export function teamListUnchecked(list: Pick<ReturnType<typeof useTeamList>, 'loaded' | 'teams'>) {
  return !list.loaded || list.teams.some((team) => team.unchecked);
}

/**
 * The same answer for one bout: one of its teams (`teamIds`) is `unchecked` in the list, or is not
 * in it, or the list is not loaded or failed.
 */
export function boutTeamsUnchecked(
  list: Pick<ReturnType<typeof useTeamList>, 'loaded' | 'teams'>,
  teamIds: ReadonlyArray<string | null | undefined>,
) {
  if (!list.loaded) return true;
  return teamIds.some((id) => {
    if (!id) return false;
    const team = list.teams.find((candidate) => candidate.id === id);
    return team === undefined || team.unchecked;
  });
}

/**
 * The teams of one team Tournament, and the writes on them (`tournaments/:id/teams`, T3). The list
 * is read again after every write, taken or refused: a refused write after a taken one must not
 * leave the screen showing what is not saved.
 */
export function useTeams(tournamentId: string) {
  const list = useTeamList(tournamentId);
  const base = `/api/v1/tournaments/${tournamentId}/teams`;
  type Init = Parameters<typeof apiRequest>[2];
  const send = async <T = Team>(path: string, init: Init) => {
    const r = await apiRequest<T>(apiUrl, `${base}${path}`, init);
    await list.reload();
    return r;
  };
  const write = async (path: string, init: Init): Promise<TeamWrite> => {
    const r = await send(path, init);
    return r.ok ? { ok: true } : { ok: false, failure: r };
  };

  /**
   * An existing team's save (slice 1c-2a, call 19): its members first, only when they changed
   * against `loaded` (the team as the dialog loaded it), then its other fields, only once the
   * members write was taken. Two writes, each whole: a refused second one leaves the members saved,
   * and its answer carries the team as that first write left it.
   */
  async function save(loaded: Team, form: TeamForm): Promise<TeamSave> {
    let membersSaved: Team | undefined;
    if (membersChanged(loaded, form)) {
      const body = membersBody(loaded, form);
      const r = await send(`/${loaded.id}/members`, { method: 'PUT', body });
      if (!r.ok) return { ok: false, failure: r };
      membersSaved = r.data;
    }
    const done = await write(`/${loaded.id}`, { method: 'PATCH', body: updateBody(form) });
    return done.ok || !membersSaved ? done : { ...done, membersSaved };
  }

  return {
    ...list,
    create: (body: Record<string, unknown>) => write('', { method: 'POST', body }),
    save,
    remove: (teamId: string) => write(`/${teamId}`, { method: 'DELETE' }),
    /** "Refresh ratings" (slice 7a, Call 7): its answer, and the list read again. */
    refreshRatings: () => send<TeamRatingsRefreshAnswer>('/refresh-ratings', { method: 'POST' }),
    /** A team's logo: an upload (multipart, as the Tournament logo), or a removal (null). */
    logoOf: (teamId: string) => ({
      upload: (file: File) => {
        const body = new FormData();
        body.append('file', file);
        return write(`/${teamId}/logo`, { method: 'POST', body });
      },
      remove: () => write(`/${teamId}`, { method: 'PATCH', body: { logoUrl: null } }),
    }),
  };
}
