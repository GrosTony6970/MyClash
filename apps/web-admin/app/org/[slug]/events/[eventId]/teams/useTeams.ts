'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, type ApiFailure, type ApiResult } from '@myclash/api-client';
import type { Locale } from '@myclash/i18n/runtime';
import type { TeamOutAnswer, TeamOutStatus } from '@myclash/types/team-out';
import type { ShownFinding } from '@myclash/types/team-rules';
import type {
  TeamDrawAnswer,
  TeamMembersAnswer,
  TeamRatingsRefreshAnswer,
} from '@myclash/types/team-view';
import { getPublicApiUrl } from '@/lib/api-url';
import { conflictReason } from '@/lib/named-refusal';
import {
  membersBody,
  membersChanged,
  rosterAsRead,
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
 * A save's answer. A taken save that wrote members says whether HEMA Ratings could be read for them
 * (`ratingsNotRead`, Call 33; absent when it wrote none). A save refused after its members write
 * was taken carries that write's answer: the team as it left it, which the dialog compares its next
 * save with, and its `ratingsNotRead`. A save refused because another organiser changed the team
 * (`team_changed`) carries the team as read again (`now`), null when it could not be read.
 */
export type TeamSave =
  | { ok: true; ratingsNotRead?: boolean }
  | { ok: false; failure: ApiFailure }
  | { ok: false; failure: ApiFailure; membersSaved: TeamMembersAnswer }
  | { ok: false; failure: ApiFailure; now: Team | null };

/** The team a refused save leaves the dialog with, in place of the one it loaded; null: that one. */
export function teamAfter(save: TeamSave): Team | null {
  if ('membersSaved' in save) return save.membersSaved;
  return 'now' in save ? save.now : null;
}

/**
 * Whether the members write a save took could not read HEMA Ratings (Call 33), taken or refused
 * after it (a refused second write); undefined when the save took no members write.
 */
export function ratingsNotReadOf(save: TeamSave): boolean | undefined {
  if (save.ok) return save.ratingsNotRead;
  return 'membersSaved' in save ? save.membersSaved.ratingsNotRead === true : undefined;
}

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
 *
 * `reload` answers the teams it read, also when a newer read has taken its place on the screen; null
 * when it could not read them.
 */
export function useTeamList(tournamentId: string | null) {
  const [answer, setAnswer] = useState<{
    tournamentId: string;
    teams: Team[];
    failure: ApiFailure | null;
  } | null>(null);
  const latestRead = useRef(0);
  const reload = useCallback(async (): Promise<Team[] | null> => {
    const read = ++latestRead.current;
    if (tournamentId === null) return null;
    const r = await apiRequest<Team[]>(apiUrl, `/api/v1/tournaments/${tournamentId}/teams`);
    const teams = r.ok ? r.data : null;
    if (read !== latestRead.current) return teams;
    setAnswer((last) => ({
      tournamentId,
      teams: teams ?? (last?.tournamentId === tournamentId ? last.teams : []),
      failure: r.ok ? null : r,
    }));
    return teams;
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

type Init = Parameters<typeof apiRequest>[2];

/** A write's answer, and the list as read after it; null when it could not be read. */
interface Sent<T> {
  r: ApiResult<T>;
  teams: Team[] | null;
}

/** The two writes a save sends, each followed by a read of the list (`useTeams`). */
interface SaveWrites {
  sendAndRead: (path: string, init: Init) => Promise<Sent<TeamMembersAnswer>>;
  write: (path: string, init: Init) => Promise<TeamWrite>;
}

/**
 * An existing team's save (slice 1c-2a, call 19): its members first, only when they changed
 * against `loaded` (the team as the dialog loaded it), then the other fields that changed
 * (`updateBody`), only once the members write was taken. Nothing changed: nothing sent. Two writes,
 * each whole: a refused second one leaves the members saved, and its answer carries the team as that
 * first write left it. THE RACE of two organisers on one roster: the server refuses the later save
 * (`team_changed`), and the answer carries the team as the read after it holds it. `accept`: the
 * findings the organiser accepts as they are ("Save and accept", Call 15), as shown, sent with the
 * members.
 */
async function saveTeam(
  { sendAndRead, write }: SaveWrites,
  loaded: Team,
  form: TeamForm,
  accept?: ShownFinding[],
): Promise<TeamSave> {
  let membersSaved: TeamMembersAnswer | undefined;
  if (membersChanged(loaded, form)) {
    const body = { ...membersBody(loaded, form), ...(accept ? { accept } : {}) };
    const { r, teams } = await sendAndRead(`/${loaded.id}/members`, { method: 'PUT', body });
    if (!r.ok) {
      const refused = { ok: false, failure: r } as const;
      if (conflictReason(r) !== 'team_changed') return refused;
      return { ...refused, now: teams?.find((team) => team.id === loaded.id) ?? null };
    }
    membersSaved = r.data;
  }
  const body = updateBody(loaded, form);
  const done: TeamWrite =
    Object.keys(body).length > 0
      ? await write(`/${loaded.id}`, { method: 'PATCH', body })
      : { ok: true };
  if (!done.ok) return membersSaved ? { ...done, membersSaved } : done;
  return membersSaved ? { ok: true, ratingsNotRead: membersSaved.ratingsNotRead === true } : done;
}

/**
 * The teams of one team Tournament, and the writes on them (`tournaments/:id/teams`, T3). The list
 * is read again after every write, taken or refused: a refused write after a taken one must not
 * leave the screen showing what is not saved.
 */
export function useTeams(tournamentId: string) {
  const list = useTeamList(tournamentId);
  const base = `/api/v1/tournaments/${tournamentId}/teams`;
  const sendAndRead = async <T = Team>(path: string, init: Init): Promise<Sent<T>> => {
    const r = await apiRequest<T>(apiUrl, `${base}${path}`, init);
    return { r, teams: await list.reload() };
  };
  const send = async <T = Team>(path: string, init: Init) => (await sendAndRead<T>(path, init)).r;
  const write = async (path: string, init: Init): Promise<TeamWrite> => {
    const r = await send(path, init);
    return r.ok ? { ok: true } : { ok: false, failure: r };
  };

  return {
    ...list,
    create: (body: Record<string, unknown>) => write('', { method: 'POST', body }),
    save: (loaded: Team, form: TeamForm, accept?: ShownFinding[]) =>
      saveTeam({ sendAndRead, write }, loaded, form, accept),
    remove: (teamId: string) => write(`/${teamId}`, { method: 'DELETE' }),
    /** "Draw teams" (slice 5): the new teams and who is left over, and the list read again. */
    draw: (body: { personIds: string[]; mode: 'order' | 'random'; locale: Locale }) =>
      send<TeamDrawAnswer>('/draw', { method: 'POST', body }),
    /** "Refresh ratings" (slice 7a, Call 7): its answer, and the list read again. */
    refreshRatings: () => send<TeamRatingsRefreshAnswer>('/refresh-ratings', { method: 'POST' }),
    /** "Accept as it is" (slice 7a, Call 15): the findings accepted and the roster, as the row showed them. */
    accept: (team: Team, findings: ShownFinding[]) =>
      write(`/${team.id}/accept`, {
        method: 'POST',
        body: { findings, expected: rosterAsRead(team) },
      }),
    /**
     * Take a team out, or bring it back (`outStatus` null; slice 8, Call 84): `expected` is its
     * status as the list read it. Its answer, and the list read again, taken or refused.
     */
    setOut: (
      teamId: string,
      body: { outStatus: TeamOutStatus | null; expected: TeamOutStatus | null },
    ) => send<TeamOutAnswer>(`/${teamId}/out`, { method: 'PATCH', body }),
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
