'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import {
  DEFAULT_FORMAT,
  formatIssues,
  tournamentFormatOf,
  type FormatRule,
  type PoolRoundState,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import { getPublicApiUrl } from '@/lib/api-url';
import { kindRefusal } from '@/lib/named-refusal';
import { closedParts, sameFormat, type ClosedParts } from './format-words';

const apiUrl = getPublicApiUrl();

type Status = 'loading' | 'failed' | 'ready';

const OPEN: ClosedParts = { fewestRounds: 1, cutClosed: [false, false], cardClosed: false };

/** Each rule of the cuts (`formatIssues`), in the organiser's words. */
const RULE_KEYS: Record<FormatRule, string> = {
  tiers_need_upper: 'organizer.tournaments.poolRounds.rule.tiersNeedUpper',
  lower_seats_fill_next: 'organizer.tournaments.poolRounds.rule.lowerSeatsFillNext',
  round_three_too_many: 'organizer.tournaments.poolRounds.rule.roundThreeTooMany',
  format_empty: 'organizer.tournaments.poolRounds.rule.formatEmpty',
  rounds_need_pools: 'organizer.tournaments.poolRounds.rule.roundsNeedPools',
  team_format: 'organizer.tournaments.poolRounds.rule.teamFormat',
  pool_size: 'organizer.tournaments.poolRounds.rule.poolSize',
  bracket_size: 'organizer.tournaments.poolRounds.rule.bracketSize',
};

/** The stored format, the Tournament's kind, and what its rounds no longer let change. */
async function readFormat(tournamentId: string) {
  const [tournament, rounds] = await Promise.all([
    apiRequest<Record<string, unknown>>(apiUrl, `/api/v1/tournaments/${tournamentId}`),
    apiRequest<PoolRoundState[]>(apiUrl, `/api/v1/tournaments/${tournamentId}/pool-rounds`),
  ]);
  if (!tournament.ok || !rounds.ok) return null;
  return {
    team: tournament.data['entrant_kind'] === 'team',
    format: tournamentFormatOf(tournament.data['format_json']),
    closed: closedParts(rounds.data),
  };
}

/**
 * A Tournament's pool rounds, who goes on after each, and its ranking card (S2 part 2, Task 15):
 * the ONE read and the ONE save of the format, for the settings Format tab and the wizard's Format
 * step. A team Tournament has one pool round: it shows no format (`team`).
 *
 * The races named: a read that answers after a newer one started (Retry) is dropped. Two organisers
 * save at once: the last save wins, and the server refuses a format below a round that exists, or
 * a change a drawn round or a started bout settled; the refusal is said in words.
 */
export function useTournamentFormat(tournamentId: string) {
  const { t } = useI18n();
  const toast = useToast();
  const { status, team, format, setFormat, saved, setSaved, closed, reload } =
    useFormatRead(tournamentId);
  const [saving, setSaving] = useState(false);

  /** Sends the format when it changed; whether it is stored now. */
  async function save(): Promise<boolean> {
    if (sameFormat(format, saved)) return true;
    // A rule of the format the API would refuse in English: said here first, in her language.
    const issue = formatIssues(format)[0];
    if (issue) {
      toast.error(t(RULE_KEYS[issue.rule]));
      return false;
    }
    const sent = format;
    setSaving(true);
    const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
      method: 'PATCH',
      body: { format: sent },
    });
    setSaving(false);
    if (r.ok) {
      setSaved(sent);
      return true;
    }
    const message =
      kindRefusal(r, t) ?? failureMessage(r, t, t('organizer.tournaments.poolRounds.saveError'));
    if (message) toast.error(message);
    return false;
  }

  return {
    status,
    team,
    format,
    closed,
    dirty: status === 'ready' && !sameFormat(format, saved),
    saving,
    set: setFormat,
    save,
    reload,
  };
}

/** The read half. The race handled: a read that answers after a newer one started is dropped. */
function useFormatRead(tournamentId: string) {
  const [status, setStatus] = useState<Status>('loading');
  const [team, setTeam] = useState(false);
  const [format, setFormat] = useState<TournamentFormat>(DEFAULT_FORMAT);
  const [saved, setSaved] = useState<TournamentFormat>(DEFAULT_FORMAT);
  const [closed, setClosed] = useState<ClosedParts>(OPEN);
  const latest = useRef(0);

  const read = useCallback(() => {
    const at = ++latest.current;
    void readFormat(tournamentId).then((answer) => {
      if (at !== latest.current) return;
      if (!answer) return setStatus('failed');
      setTeam(answer.team);
      setFormat(answer.format);
      setSaved(answer.format);
      setClosed(answer.closed);
      setStatus('ready');
    });
  }, [tournamentId]);
  useEffect(() => read(), [read]);
  const reload = () => {
    setStatus('loading');
    read();
  };
  return { status, team, format, setFormat, saved, setSaved, closed, reload };
}

export type TournamentFormatState = ReturnType<typeof useTournamentFormat>;
