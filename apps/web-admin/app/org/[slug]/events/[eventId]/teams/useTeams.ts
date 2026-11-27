'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, type ApiFailure } from '@myclash/api-client';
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
 * THE RACE: a read sent before a write can land after the read sent after it. Only the newest
 * read's answer is kept. (A switch of Tournament mounts a new panel, so a read of the last one
 * lands nowhere.)
 */
function useTeamList(tournamentId: string) {
  const [teams, setTeams] = useState<Team[]>([]);
  const [loadFailure, setLoadFailure] = useState<ApiFailure | null>(null);
  const [loading, setLoading] = useState(true);
  const latestRead = useRef(0);
  const reload = useCallback(async () => {
    const read = ++latestRead.current;
    const r = await apiRequest<Team[]>(apiUrl, `/api/v1/tournaments/${tournamentId}/teams`);
    if (read !== latestRead.current) return;
    setLoading(false);
    setLoadFailure(r.ok ? null : r);
    if (r.ok) setTeams(r.data);
  }, [tournamentId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the read's answer is set after it lands, not synchronously
    void reload();
  }, [reload]);
  return { teams, loading, loadFailure, reload };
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
  const send = async (path: string, init: Init) => {
    const r = await apiRequest<Team>(apiUrl, `${base}${path}`, init);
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
