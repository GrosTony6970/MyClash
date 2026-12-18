'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import {
  DEFAULT_FORMAT,
  formatIssues,
  formatOrDamaged,
  type FormatRule,
  type PoolRoundState,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import { getPublicApiUrl } from '@/lib/api-url';
import { useOrganizerSelectedEvent } from '@/components/organizer-event-context';
import { formatName } from '@/lib/format-card-words';
import { kindRefusal } from '@/lib/named-refusal';
import {
  bracketToDelete,
  closedParts,
  phasesAfterRefusal,
  sameFormat,
  type ClosedParts,
  type PhasesNow,
} from './format-words';
import { useBracketSwap } from './useBracketSwap';

const apiUrl = getPublicApiUrl();

type Status = 'loading' | 'failed' | 'ready';

const OPEN: ClosedParts = { fewestRounds: 1, cutClosed: [false, false], cardClosed: false };
const NO_PHASES: PhasesNow = { types: [], bracket: null };

/** Each rule of the cuts (`formatIssues`), in the organiser's words. */
const RULE_KEYS: Record<FormatRule, string> = {
  tiers_need_upper: 'organizer.tournaments.poolRounds.rule.tiersNeedUpper',
  lower_seats_fill_next: 'organizer.tournaments.poolRounds.rule.lowerSeatsFillNext',
  round_three_too_many: 'organizer.tournaments.poolRounds.rule.roundThreeTooMany',
  format_empty: 'organizer.tournaments.poolRounds.rule.formatEmpty',
  rounds_need_pools: 'organizer.tournaments.poolRounds.rule.roundsNeedPools',
  pool_size: 'organizer.tournaments.poolRounds.rule.poolSize',
  bracket_size: 'organizer.tournaments.poolRounds.rule.bracketSize',
};
/** A team Tournament's words for the rules that name Fighters (slice 6 part 2). */
const TEAM_RULE_KEYS: Partial<Record<FormatRule, string>> = {
  tiers_need_upper: 'organizer.tournaments.poolRounds.rule.tiersNeedUpperTeams',
  round_three_too_many: 'organizer.tournaments.poolRounds.rule.roundThreeTooManyTeams',
};

/**
 * The stored format, the Tournament's kind, the phases it has (S3: they close the cards that would
 * drop them) and what its rounds no longer let change.
 */
async function readFormat(tournamentId: string) {
  const [tournament, rounds] = await Promise.all([
    apiRequest<Record<string, unknown>>(apiUrl, `/api/v1/tournaments/${tournamentId}`),
    apiRequest<PoolRoundState[]>(apiUrl, `/api/v1/tournaments/${tournamentId}/pool-rounds`),
  ]);
  if (!tournament.ok) return null;
  const stored = formatOrDamaged(tournament.data['format_json']);
  // Ruling 69: the rounds of a damaged format cannot be read either (the API answers 500), and the
  // repair needs none: nothing is closed, and a round in the way refuses the save in words.
  const damaged = stored === 'damaged';
  if (!damaged && !rounds.ok) return null;
  return {
    team: tournament.data['entrant_kind'] === 'team',
    // Ruling 77: an ended Tournament's format is locked; the tab says so before any Save.
    completed: tournament.data['status'] === 'completed',
    // Ruling 69: a damaged one starts from the default; nothing is stored until she saves.
    format: damaged ? DEFAULT_FORMAT : stored,
    saved: damaged ? null : stored,
    phases: {
      types: tournament.data['phase_types'],
      bracket: tournament.data['bracket'],
    } as PhasesNow,
    closed: rounds.ok && !damaged ? closedParts(rounds.data) : OPEN,
  };
}

/**
 * A Tournament's format (S3: the card, or Custom's start and ending, the pool rounds and who goes on
 * after each, the ranking card, the sizes): the ONE read and the ONE save, for the settings Format
 * tab and the wizard's Format step. A team Tournament is offered its three cards.
 *
 * The races named: a read that answers after a newer one started (Retry) is dropped. Two organisers
 * save at once: the last save wins, and the server refuses a format below a round that exists, a
 * change a drawn round or a started bout settled, or one that drops a phase that exists; the refusal
 * is said in words. The bracket a save drops is deleted first, after a confirm (`useBracketSwap`,
 * which names its own races).
 */
export function useTournamentFormat(tournamentId: string) {
  const read = useFormatRead(tournamentId);
  const { save, saving, swapDialog } = useFormatSave(tournamentId, read);
  return {
    status: read.status,
    team: read.team,
    format: read.format,
    phases: read.phases,
    closed: read.closed,
    /** The Tournament has ended (ruling 77): its format is locked, the tab offers no Save. */
    completed: read.completed,
    /** The stored format cannot be read (ruling 69): the form says so, and a save replaces it. */
    damaged: read.status === 'ready' && read.saved === null,
    dirty: read.status === 'ready' && !sameFormat(read.format, read.saved),
    saving,
    set: read.setFormat,
    save,
    reload: read.reload,
    /** The confirm of a bracket deleted by a save: the form renders it once. */
    swapDialog,
  };
}

/** The save half: the rules said first, the bracket it drops deleted after a confirm, then the PATCH. */
function useFormatSave(tournamentId: string, read: ReturnType<typeof useFormatRead>) {
  const { t } = useI18n();
  const toast = useToast();
  const bracketSwap = useBracketSwap();
  const send = useFormatSend(tournamentId, read);
  const [saving, setSaving] = useState(false);
  const { format, saved, phases } = read;

  /** Sends the format when it changed; whether it is stored now. */
  async function save(): Promise<boolean> {
    if (sameFormat(format, saved)) return true;
    // A rule of the format the API would refuse in English: said here first, in her language.
    const issue = formatIssues(format)[0];
    if (issue) {
      toast.error(t((read.team ? TEAM_RULE_KEYS[issue.rule] : undefined) ?? RULE_KEYS[issue.rule]));
      return false;
    }
    const sent = format;
    setSaving(true);
    const stored = (await clearBracketFor(sent)) && (await send(sent));
    setSaving(false);
    return stored;
  }

  /** Ruling 66: the bracket `sent` drops, deleted after a confirm; whether nothing stands in the way. */
  async function clearBracketFor(sent: TournamentFormat): Promise<boolean> {
    const doomed = bracketToDelete(sent, phases);
    if (!doomed) return true;
    if (!(await bracketSwap.swap(doomed.id, formatName(sent, t)))) return false;
    read.setPhases({ types: phases.types.filter((type) => type !== doomed.type), bracket: null });
    return true;
  }

  return { save, saving, swapDialog: bracketSwap.dialog };
}

/** The PATCH, and what its answer changes: the stored format, the Event's menu, the phases. */
function useFormatSend(tournamentId: string, read: ReturnType<typeof useFormatRead>) {
  const { t } = useI18n();
  const toast = useToast();
  const { refetchEvents } = useOrganizerSelectedEvent();
  return async function send(sent: TournamentFormat): Promise<boolean> {
    const r = await patchFormat(tournamentId, sent);
    if (r.ok) {
      read.setSaved(sent);
      // The menu's Pools, Swiss and Bracket follow the Event's formats: read the list again. The
      // context keeps the newest answer, so an older read landing late cannot undo it.
      void refetchEvents();
      return true;
    }
    // The Tournament ended meanwhile (ruling 77): the tab locks as if it had read it ended.
    if (r.kind === 'http' && r.code === 'tournament_completed') read.setCompleted(true);
    // A phase made meanwhile: the cards and the next Save follow it without a reload.
    read.setPhases((now) => phasesAfterRefusal(now, r));
    const message = refusalOf(r, t);
    if (message) toast.error(message);
    return false;
  };
}

const patchFormat = (tournamentId: string, format: TournamentFormat) =>
  apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, { method: 'PATCH', body: { format } });

/** A refused save in the organiser's words: a named refusal of the format or the kind, else the usual. */
const refusalOf = (r: ApiFailure, t: Translator) =>
  kindRefusal(r, t) ?? failureMessage(r, t, t('organizer.tournaments.poolRounds.saveError'));

/** The read half. The race handled: a read that answers after a newer one started is dropped. */
function useFormatRead(tournamentId: string) {
  const [status, setStatus] = useState<Status>('loading');
  const [team, setTeam] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [format, setFormat] = useState<TournamentFormat>(DEFAULT_FORMAT);
  // Null: the stored format is damaged (ruling 69); any format differs from it.
  const [saved, setSaved] = useState<TournamentFormat | null>(DEFAULT_FORMAT);
  const [phases, setPhases] = useState<PhasesNow>(NO_PHASES);
  const [closed, setClosed] = useState<ClosedParts>(OPEN);
  const latest = useRef(0);

  const read = useCallback(() => {
    const at = ++latest.current;
    void readFormat(tournamentId).then((answer) => {
      if (at !== latest.current) return;
      if (!answer) return setStatus('failed');
      setTeam(answer.team);
      setCompleted(answer.completed);
      setFormat(answer.format);
      setSaved(answer.saved);
      setPhases(answer.phases);
      setClosed(answer.closed);
      setStatus('ready');
    });
  }, [tournamentId]);
  useEffect(() => read(), [read]);
  const reload = () => {
    setStatus('loading');
    read();
  };
  return {
    status,
    team,
    completed,
    setCompleted,
    format,
    setFormat,
    saved,
    setSaved,
    phases,
    setPhases,
    closed,
    reload,
  };
}

export type TournamentFormatState = ReturnType<typeof useTournamentFormat>;
