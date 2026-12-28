'use client';

/**
 * Pool & bracket management — T-704
 * Route: /org/[slug]/events/[eventId]/pools
 *
 * AC:
 *   ✓ Pool count + size configurable
 *   ✓ Manual override of pool assignments (drag-drop)
 *   ✓ "Force regenerate" with confirmation modal
 *   ✓ Fighter/referee conflict detection (hard constraint)
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { EventCrumb, OrgCrumb } from '@/components/Crumbs';
import {
  ConfirmDialog,
  HelpTooltip,
  RowActionButton,
  TournamentColorDot,
  useToast,
  nameOrUnknown,
} from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { MatchesTab } from './_tabs/MatchesTab';
import { StandingsTab } from './_tabs/StandingsTab';
import { RefereesTab } from './_tabs/RefereesTab';
import { parseHashTab } from './parse-hash-tab';
import { RegenerateConfirms } from './RegenerateConfirms';
import { codeOf, namedRefusal, refusalSentence } from './_rounds/round-actions';
import { namesOf } from './_rounds/round-names';
import { PreparedPools } from './_rounds/PreparedPools';
import { PoolLevel } from './_rounds/PoolLevel';
import { ReserveButton } from './_rounds/ReserveButton';
import { RoundBeforeWatch } from './_rounds/RoundBeforeWatch';
import { RoundNotices } from './_rounds/RoundNotices';
import { OverBlockNotice, type OverBlock } from '@/components/OverBlockNotice';
import { RoundPanel } from './_rounds/RoundPanel';
import { RoundSwitch } from './_rounds/RoundSwitch';
import { usePoolRounds } from './_rounds/usePoolRounds';
import { useShownView } from './_rounds/useShownView';
import { POOL_SIZES, POOL_TARGET_DEFAULT, type PhaseType } from '@myclash/types/tournament-format';
import { TeamSpreadChoice } from './TeamSpreadChoice';
import { recordConflictCheck, type ConflictChecks } from './conflict-checks';
import { RefereeVerdictBanner } from '@/components/RefereeVerdictBanner';
import { UncheckedFightersNotice } from '@/components/UncheckedFightersNotice';
import type { RefereeConflictEntry } from '@/lib/referee-reasons';
import { useEventStatus } from '../_hooks/useEventStatus';
import { apiRequest, failureMessage, type ApiFailure, type ApiResult } from '@myclash/api-client';
import { discardFailureMessage, foughtBoutsAtStake } from '@/lib/discard-refusal';
import { kindRefusal } from '@/lib/named-refusal';
import { NOT_IN_FORMAT_KEYS, phaseNotInFormat } from '@/lib/phase-not-in-format';
import { pageFormat, phaseChoices } from '@/lib/tournaments-using';
import { PhaseNotInFormat } from '@/components/PhaseNotInFormat';
import { ReadFailed } from '@/components/ReadFailed';
import { getPublicApiUrl } from '@/lib/api-url';
import { withTournament } from '@/lib/tournament-choice';
import { useTournamentChoice } from '@/hooks/useTournamentChoice';
import { teamListUnchecked, useTeamList } from '../teams/useTeams';
import { TeamRulesNotice } from '../teams/_components/TeamRulesNotice';
import {
  generateBody,
  mayBeHalfDone,
  ratingTitleKey,
  seatBody,
  seatKindOf,
  seatRefusal,
  seatWords,
  type PoolMemberSeat,
  type TeamSpread,
} from './pool-seats';
import type { PoolSeat } from '@myclash/types/pool-standings';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Pool {
  id: string;
  name: string;
  /** Its level in a round with levels (S2 part 3), null in any other. */
  tier?: 'upper' | 'lower' | null;
  members: PoolMemberSeat[];
}

/** Every pool round's phase, and every Pool with its round (0313). */
interface PoolsResponse {
  rounds: Array<{ round: number; phaseId: string; drawnAt: string | null }>;
  pools: Array<Pool & { round: number }>;
}

/** A seat with none in the round shown; a later round says who did not go on (S2 part 2). */
type UnassignedSeat = PoolSeat & { wentOn?: boolean };

const UNASSIGNED_DROP_ID = '__unassigned__';

/** The one checker's verdicts that concern this Tournament (ADR-016). */
interface ConflictResult {
  conflicts: RefereeConflictEntry[];
}

/**
 * A body with no verdict list is a failed check, not a clean one: a changed shape must
 * say "could not be checked" rather than render nothing (hard rule 8).
 */
function asConflictResult(data: unknown): ConflictResult | null {
  const conflicts = (data as { conflicts?: unknown } | null)?.conflicts;
  return Array.isArray(conflicts) ? { conflicts: conflicts as RefereeConflictEntry[] } : null;
}

// ── Tab shell ─────────────────────────────────────────────────────────────────

type TabKey = 'configure' | 'matches' | 'standings' | 'referees';

const TABS: Array<{ key: TabKey; labelKey: string }> = [
  { key: 'configure', labelKey: 'organizer.pools.tabs.configure' },
  { key: 'matches', labelKey: 'organizer.pools.tabs.matches' },
  { key: 'standings', labelKey: 'organizer.pools.tabs.standings' },
  { key: 'referees', labelKey: 'organizer.pools.tabs.referees' },
];

function readHashTab(): TabKey {
  if (typeof window === 'undefined') return 'configure';
  // Inner tabs (e.g. StandingsTab) layer their own state into the
  // hash as `<tab>-<inner-state>` — read just the leading segment so
  // `#standings-by-pool` stays on the Standings tab instead of
  // falling through to the default and yanking the operator back.
  return (
    parseHashTab(
      window.location.hash,
      TABS.map((t) => t.key),
    ) ?? 'configure'
  );
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function PoolsPage() {
  const params = useParams<{ slug: string; eventId: string }>();
  const { slug, eventId } = params;
  const apiUrl = getPublicApiUrl();
  const { t } = useI18n();
  const { isReadOnly, event } = useEventStatus(eventId);

  const [tournaments, setTournaments] = useState<
    Array<{
      id: string;
      name: string;
      color?: string | null;
      entrant_kind?: string | null;
      team_rules?: unknown;
      format_json?: unknown;
    }>
  >([]);
  const [listRead, setListRead] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [listAttempt, setListAttempt] = useState(0);
  // Ruling 67: the picker offers the Tournaments whose format has Pools; one a link names
  // without it opens too, and the page says so instead of offering its buttons.
  const linked = useSearchParams().get('tournamentId');
  const choices = phaseChoices(tournaments, 'pools', linked);
  const [selectedTournament, setSelectedTournament] = useTournamentChoice(eventId, choices.ids);
  const outside = choices.outside(selectedTournament);
  // Derived: the row matching the active id, surfaced to the
  // breadcrumb + picker so the tournament name follows the operator
  // across every subtab without threading a new prop.
  const selectedTournamentObj = tournaments.find((t) => t.id === selectedTournament) ?? null;
  // A team Tournament seats teams. Until the list lands the page reads individual, and a
  // generation sent then is refused by the API with its own sentence (`entrant_kind_field`).
  const seatKind = seatKindOf(selectedTournamentObj);
  const words = seatWords(seatKind);
  // The notice's source: the team list of the chosen team Tournament (none read otherwise).
  const teamList = useTeamList(seatKind === 'team' ? selectedTournament : null);
  // Its pool rounds (S2 part 2): a Tournament of one round reads and shows what it did before.
  const format = pageFormat(selectedTournamentObj?.format_json);
  // Both kinds play their format's pool rounds (ruling 1427).
  const poolRounds = format.poolRounds;
  const rounds = usePoolRounds(selectedTournament, poolRounds);
  const round = rounds.round;
  // What this render shows: an answer that comes after a switch finds another one (`useShownView`).
  const view = useShownView({
    tournamentId: selectedTournament,
    tournamentName: selectedTournamentObj?.name ?? '',
    round,
    rounds: poolRounds,
  });
  const laterRound = round > 1;
  const laterRoundUndrawn = laterRound && rounds.state?.state !== 'drawn';
  // Null until read: "no Pools yet", and Generate, need an answer that says so.
  const [pools, setPools] = useState<Pool[] | null>(null);
  const [poolsError, setPoolsError] = useState<string | null>(null);
  const [poolPhaseId, setPoolPhaseId] = useState<string | null>(null);
  // Every round's phases and Pools, as the Pools read gave them: the names a tie or a notice says.
  const [poolsRead, setPoolsRead] = useState<PoolsResponse | null>(null);
  // Kept per Tournament, so a check that answers after a switch stays with its own.
  const [conflictChecks, setConflictChecks] = useState<ConflictChecks<ConflictResult>>({});
  const conflictCheckSeq = useRef(0);
  const conflictCheck = conflictChecks[selectedTournament];
  const conflicts = conflictCheck?.result ?? null;
  const conflictCheckFailed = conflictCheck !== undefined && conflictCheck.result === null;

  // Config
  const [mode, setMode] = useState<'poolCount' | 'targetSize'>('targetSize');
  const [poolCount, setPoolCount] = useState(4);
  // The size picked here, kept with its Tournament: another starts from its own format's (S3).
  const [sizePick, setSizePick] = useState<{ tournamentId: string; size: number } | null>(null);
  const targetSize =
    sizePick?.tournamentId === selectedTournament
      ? sizePick.size
      : (format.poolSize ?? POOL_TARGET_DEFAULT);
  const setTargetSize = (next: (size: number) => number) =>
    setSizePick({ tournamentId: selectedTournament, size: next(targetSize) });
  // The Pools the format does not run, said with its Format tab (S3), kept with its Tournament.
  const [refusedPhase, setRefusedPhase] = useState<{
    tournamentId: string;
    phase: PhaseType;
  } | null>(null);
  const notInFormat = refusedPhase?.tournamentId === selectedTournament ? refusedPhase.phase : null;
  /** A refusal of the format, said with its Format tab, and in a toast once she left; whether it was one. */
  const saidNotInFormat = (failure: ApiFailure): boolean => {
    const phase = phaseNotInFormat(failure, 'pool');
    if (!phase) return false;
    setRefusedPhase({ tournamentId: selectedTournament, phase });
    if (!view.isShown()) toast.error(view.said(t(NOT_IN_FORMAT_KEYS[phase])));
    return true;
  };
  const [schoolSep, setSchoolSep] = useState(true);
  const [skillBalance, setSkillBalance] = useState(true);
  const [teamSpread, setTeamSpread] = useState<TeamSpread>('seed');

  // UI state
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A Generate or a seat edit taken whose follow of the out entrants failed (Call 27): said on every
  // tab until the next one taken or a Tournament switch. A refused one leaves it: the bouts are as
  // said.
  const [outFollowFailed, setOutFollowFailed] = useState(false);
  /** The warning at the last Generate or draw (ruling 76) of each view, kept under its key. */
  const [overBlocks, setOverBlocks] = useState<Readonly<Record<string, OverBlock>>>({});
  const keepOverBlock = (over: OverBlock) =>
    setOverBlocks((kept) => ({ ...kept, [view.key]: over }));
  const [showForceConfirm, setShowForceConfirm] = useState(false);
  // How many fought bouts a forced regeneration would delete; null = not asked.
  const [foughtAtStake, setFoughtAtStake] = useState<number | null>(null);
  const [existingPhase, setExistingPhase] = useState(false);
  // Lifecycle (delete one, delete all, add empty)
  const [pendingDeletePoolId, setPendingDeletePoolId] = useState<string | null>(null);
  const [pendingDeleteAll, setPendingDeleteAll] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const toast = useToast();

  // ── Tab state ───────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<TabKey>('configure');

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs the active tab from the URL hash on mount and on hashchange
    setActiveTab(readHashTab());
    function onHash() {
      setActiveTab(readHashTab());
    }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  function selectTab(key: TabKey) {
    // eslint-disable-next-line react-hooks/immutability -- intentional navigation side-effect: hashchange listener drives the tab state
    window.location.hash = `#${key}`;
  }

  // Drag state. fromPoolId === UNASSIGNED_DROP_ID means the entrant is dragged
  // from the unassigned bucket (no source pool delete needed).
  const [dragging, setDragging] = useState<{
    seat: PoolSeat;
    fromPoolId: string;
  } | null>(null);

  // Unassigned bucket + member editing state
  const [unassigned, setUnassigned] = useState<UnassignedSeat[]>([]);
  // The last read of the bucket failed: what it holds may be old, and "0" is not known.
  const [unassignedError, setUnassignedError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [lockBanner, setLockBanner] = useState<string | null>(null);
  const [renamingPoolId, setRenamingPoolId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);

  // ── Load tournaments ────────────────────────────────────────────────────────

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Array<{ id: string; name: string; format_json?: unknown }>>(
      apiUrl,
      `/api/v1/events/${eventId}/tournaments`,
      { signal: controller.signal },
    ).then((r) => {
      setListError(r.ok ? null : failureMessage(r, t, t('organizer.tournaments.loadError')));
      if (!r.ok) return;
      setTournaments(r.data);
      setListRead(true);
    });
    return () => controller.abort();
  }, [eventId, apiUrl, t, listAttempt]);

  // ── Load existing pools ─────────────────────────────────────────────────────

  /**
   * The view this function was made for, read again. A view she left is not: it is read when she opens it.
   * Which of two answers is painted: `useShownView`.
   */
  async function loadPools(tournamentId: string, signal?: AbortSignal) {
    if (!view.isShown()) return;
    const keeps = view.startRead();
    const [poolsRes, unassignedRes] = await Promise.all([
      apiRequest<Pool[] | PoolsResponse>(apiUrl, `/api/v1/tournaments/${tournamentId}/pools`, {
        signal,
      }),
      apiRequest<UnassignedSeat[]>(
        apiUrl,
        round > 1
          ? `/api/v1/tournaments/${tournamentId}/unassigned-fighters?round=${round}`
          : `/api/v1/tournaments/${tournamentId}/unassigned-fighters`,
        { signal },
      ),
    ]);
    if (!keeps(poolsRes.ok)) return;

    setPoolsError(
      poolsRes.ok ? null : failureMessage(poolsRes, t, t('organizer.pools.page.loadFailed')),
    );
    setUnassignedError(
      unassignedRes.ok
        ? null
        : failureMessage(unassignedRes, t, t('organizer.pools.page.unassignedLoadFailed')),
    );
    if (poolsRes.ok) {
      const data = poolsRes.data;
      // The round shown (S2 part 2); every round's Pools are kept for the names they hold.
      const nextPools = Array.isArray(data) ? data : data.pools.filter((p) => p.round === round);
      if (!Array.isArray(data)) {
        setPoolPhaseId(data.rounds.find((r) => r.round === round)?.phaseId ?? null);
        setPoolsRead(data);
      }
      setPools(nextPools);
      setExistingPhase(nextPools.length > 0);
    }

    if (unassignedRes.ok) {
      setUnassigned(unassignedRes.data);
    }
  }

  async function checkConflicts() {
    if (!selectedTournament) return;
    // A failed check SAYS so. Kept silent, it showed nothing, and nothing reads
    // as "no fighter/referee conflicts" (hard rule 8). It replaces the old strip,
    // which is older than the load or the edit that asked for this check.
    const tournamentId = selectedTournament;
    const seq = ++conflictCheckSeq.current;
    const r = await apiRequest<unknown>(
      apiUrl,
      `/api/v1/tournaments/${tournamentId}/conflict-check`,
    );
    setConflictChecks((checks) =>
      recordConflictCheck(checks, tournamentId, seq, r.ok ? asConflictResult(r.data) : null),
    );
  }

  useEffect(() => {
    if (!selectedTournament) return;
    const controller = new AbortController();
    // The last Tournament's Pools are not this one's: kept, its teams or Fighters would stand
    // in for this one's until (or, on a failed read, after) the load lands.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the per-Tournament view on a switch, before the fetch below
    setPools(null);
    setPoolsError(null);
    setUnassigned([]);
    setUnassignedError(null);
    setOutFollowFailed(false);
    // What was said or asked about the last view goes with it: a yes would go to this one.
    setError(null);
    setLockBanner(null);
    setShowForceConfirm(false);
    setFoughtAtStake(null);
    void loadPools(selectedTournament, controller.signal);
    // Checked whenever a Tournament's pools load, not only after an edit here:
    // a referee set on a Match or a bout moved on the grid makes a clash without
    // touching this page, and a Tournament never checked shows the same nothing
    // as a clean one (hard rule 8). Not aborted on a switch: the answer is kept
    // under the Tournament it was asked for (conflict-checks.ts).
    void checkConflicts();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTournament, apiUrl, round]);

  // ── What a late answer may say ──────────────────────────────────────────────

  /** What failed, under the page it is about; and a toast, which names that page once she left it. */
  function sayFailure(message: string) {
    if (view.isShown()) setError(message);
    toast.error(view.said(message));
  }

  /** What a seat edit or a rename says: under its page, or in a toast that names it. */
  function sayEdit(message: string | null) {
    if (view.isShown()) setError(message);
    else if (message) toast.error(view.said(message));
  }

  /** Did the follow of the out entrants fail (Call 27)? Said on its own page, or in a toast. */
  function sayFollow(failed: boolean | undefined) {
    if (view.isShown()) setOutFollowFailed(failed === true);
    else if (failed) toast.error(view.said(t('admin.common.outFollowFailed')));
  }

  // ── Generate pools ──────────────────────────────────────────────────────────

  /**
   * A refusal the page answers with a confirm, not with a message.
   *
   * Fought bouts would go: the second confirm names how many, and its yes sends
   * that count (rulings 280, 288). None is fought any more, the bouts her yes named
   * reset meanwhile: the first confirm, which sends 0. Pools exist, by their code,
   * which only an unforced call gets: the first confirm too. Any other refusal is
   * said: asked again, it would be refused again, for ever.
   *
   * On another page by now, she is told that a question waits and is not asked it: her yes would
   * overwrite the Pools of the Tournament now shown.
   */
  function asksToConfirm(refusal: ApiFailure): boolean {
    const fought = foughtBoutsAtStake(refusal);
    if (fought === null && codeOf(refusal) !== 'pool_phase_exists') return false;
    if (!view.isShown()) toast.error(view.said(t('organizer.pools.page.questionWaits')));
    else if (fought) setFoughtAtStake(fought);
    else setShowForceConfirm(true);
    return true;
  }

  /**
   * A generation refused, or failed: its words, or null when the page asks or says it another way.
   * The Pools are read again first, whatever it was: another organiser made or changed them meanwhile,
   * or this write landed and its answer was lost. She then sees them under the words.
   */
  async function refusalSaid(r: ApiFailure): Promise<string | null> {
    await loadPools(selectedTournament);
    // Before the overwrite question: a format without Pools is no "Pools exist" (S3).
    if (saidNotInFormat(r) || asksToConfirm(r)) return null;
    return (
      namedRefusal(r, t, seatKind === 'team') ??
      discardFailureMessage(r, t, t('admin.common.poolGenerationFailed'))
    );
  }

  /** A generation starts: what the last one said or asked goes. */
  function startGenerating() {
    setGenerating(true);
    setError(null);
    setShowForceConfirm(false);
    setFoughtAtStake(null);
    setRefusedPhase(null);
  }

  async function generate(force = false, discard = 0) {
    if (!selectedTournament) return;
    startGenerating();

    try {
      const body = generateBody(seatKind, {
        mode,
        poolCount,
        targetSize,
        schoolSeparation: schoolSep,
        skillBalance,
        teamSpread,
        discard,
      });

      // One field of the answer is read, `outFollowFailed` (Call 27): the GET endpoint below is the
      // source of truth for the full Pool[] shape (members included).
      const r = await apiRequest<{ outFollowFailed?: boolean; overBlock?: OverBlock }>(
        apiUrl,
        `/api/v1/tournaments/${selectedTournament}/generate-pools${force ? '?force=true' : ''}`,
        { method: 'POST', body },
      );

      if (!r.ok) {
        const message = await refusalSaid(r);
        if (message) throw new Error(message);
        return;
      }

      if (view.isShown()) setExistingPhase(true);
      sayFollow(r.data.outFollowFailed);
      keepOverBlock(r.data.overBlock);
      await loadPools(selectedTournament);

      // Check conflicts
      await checkConflicts();

      // Pools just created — take the operator straight to the matches view, unless she left them.
      if (view.isShown()) selectTab('matches');
    } catch (err) {
      sayFailure(err instanceof Error ? err.message : t('admin.common.poolGenerationFailed'));
    } finally {
      setGenerating(false);
    }
  }

  // ── Pool lifecycle (delete one / delete all / add empty) ──────────────────

  async function confirmDeleteOne() {
    if (!pendingDeletePoolId) return;
    setLifecycleBusy(true);
    setError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/pools/${pendingDeletePoolId}`, {
        method: 'DELETE',
      });
      if (!r.ok) {
        // A pool is refused by what still points at it — a scored bout, a
        // referee crew — and that sentence is the one the operator can act on.
        const message = refusalSentence(r, t, t('admin.common.couldNotDeletePool'));
        if (message) throw new Error(message);
        return;
      }
      toast.success(view.said(t('admin.common.poolDeletedToast')));
      setPendingDeletePoolId(null);
      if (selectedTournament) await loadPools(selectedTournament);
    } catch (err) {
      sayFailure(err instanceof Error ? err.message : t('admin.common.couldNotDeletePool'));
    } finally {
      setLifecycleBusy(false);
    }
  }

  async function confirmDeleteAll() {
    if (!selectedTournament) return;
    setLifecycleBusy(true);
    setError(null);
    try {
      // With several rounds, the round shown: with none named, the API deletes the last round.
      const r = await apiRequest(
        apiUrl,
        poolRounds > 1
          ? `/api/v1/tournaments/${selectedTournament}/pools?round=${round}`
          : `/api/v1/tournaments/${selectedTournament}/pools`,
        { method: 'DELETE' },
      );
      if (!r.ok) {
        const message = refusalSentence(r, t, t('admin.common.couldNotClearPoolLayout'));
        if (message) throw new Error(message);
        return;
      }
      toast.success(view.said(t('admin.common.allPoolsDeletedToast')));
      setPendingDeleteAll(false);
      if (view.isShown()) setExistingPhase(false);
      await loadPools(selectedTournament);
    } catch (err) {
      sayFailure(err instanceof Error ? err.message : t('admin.common.couldNotClearPoolLayout'));
    } finally {
      setLifecycleBusy(false);
    }
  }

  async function addEmptyPool() {
    if (!selectedTournament) return;
    setLifecycleBusy(true);
    setError(null);
    try {
      const r = await apiRequest<{ id: string; name: string; sortOrder: number }>(
        apiUrl,
        `/api/v1/tournaments/${selectedTournament}/pools/empty`,
        { method: 'POST' },
      );
      if (!r.ok) {
        if (saidNotInFormat(r)) return;
        const message = refusalSentence(r, t, t('admin.common.couldNotAddEmptyPool'));
        if (message) throw new Error(message);
        return;
      }
      toast.success(view.said(t('admin.common.poolAddedToast', { name: r.data.name })));
      if (view.isShown()) setExistingPhase(true);
      await loadPools(selectedTournament);
    } catch (err) {
      sayFailure(err instanceof Error ? err.message : t('admin.common.couldNotAddEmptyPool'));
    } finally {
      setLifecycleBusy(false);
    }
  }

  // Phase visibility is no longer an operator toggle — tournament status
  // is the canonical public gate (see events.service.getPublicTournamentStandings).
  // The "Notify participants" link is always reachable below once a pool
  // phase exists; operators don't need to publish anything separately.
  const notifyHref = useMemo(() => {
    if (!poolPhaseId || !selectedTournament) return null;
    const query = new URLSearchParams({
      targetType: 'fighters_and_referees',
      severity: 'info',
      tournamentId: selectedTournament,
      title: t('organizer.phaseVisibility.poolsReadyTitle'),
      body: t('organizer.phaseVisibility.poolsReadyBody'),
    });
    return `/org/${slug}/events/${eventId}/notifications?${query.toString()}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t is a stable EN-bound import from @myclash/i18n, not a reactive dependency
  }, [poolPhaseId, selectedTournament, slug, eventId]);

  const names = useMemo(() => namesOf(poolsRead, unassigned, t), [poolsRead, unassigned, t]);
  const phaseBefore = poolsRead?.rounds.find((r) => r.round === round - 1)?.phaseId ?? null;

  /** A round prepared, drawn, deleted, or a seat given to a reserve: everything it touched. */
  function roundChanged() {
    void loadPools(selectedTournament);
    rounds.reload();
    void checkConflicts();
  }

  // ── Drag-drop pool member edit ──────────────────────────────────────────────

  /**
   * The one reader for a pool edit's outcome. A 409 is its own banner — the
   * pool is locked because scoring has started, which is a state rather than a
   * mistake — and everything else is an error, in the words of `say`.
   */
  function handlePoolEditResult(
    r: ApiResult<unknown>,
    say: (failure: ApiFailure) => string | null,
  ): boolean {
    if (r.ok) {
      if (view.isShown()) setLockBanner(null);
      return true;
    }
    // A seat of the other kind of entrant is a mistake, not a locked Pool.
    const refusedKind = kindRefusal(r, t);
    if (refusedKind) {
      sayEdit(refusedKind);
      return false;
    }
    if (r.kind === 'http' && r.status === 409 && view.isShown()) {
      setLockBanner(failureMessage(r, t, t('admin.common.poolLockedScoringStarted')));
      return false;
    }
    sayEdit(say(r));
    return false;
  }

  /** The second answer says why it failed; the first call may have done half all the same. */
  function addHalfDoneWords() {
    const halfDone = t(words.seatEditFailed);
    if (!view.isShown()) return sayEdit(halfDone);
    setError((said) => (said && said !== halfDone ? `${said} ${halfDone}` : halfDone));
  }

  /**
   * A seat added, moved or removed, sent once more when the first call may be half done. The Pools
   * are read again either way: an edit that failed may have landed in part, and the layout shown
   * would be the old one.
   *
   * THE RACE: the first call may still run behind its lost answer. A seat is unique in its Pool, and
   * of two sets of bouts the API keeps the later one. Another edit of this page waits for the end
   * (`editBusy`): two Removes in one Pool at once would each make bouts for the other's Fighter.
   */
  async function editSeat(path: string, init: { method: string; body?: unknown }) {
    setEditBusy(true);
    setError(null);
    try {
      // One field of a taken answer is read, `outFollowFailed` (Call 27), as after a Generate.
      const send = () => apiRequest<{ outFollowFailed?: boolean }>(apiUrl, path, init);
      const first = await send();
      const again = mayBeHalfDone(first);
      const r = again ? await send() : first;
      const ok = handlePoolEditResult(
        r,
        (failure) => seatRefusal(failure, t) ?? failureMessage(failure, t, t(words.seatEditFailed)),
      );
      if (r.ok) sayFollow(r.data.outFollowFailed);
      if (again && !ok) addHalfDoneWords();
      await loadPools(selectedTournament);
      await checkConflicts();
    } finally {
      setEditBusy(false);
    }
  }

  async function moveMemberToPool(seat: PoolSeat, toPoolId: string) {
    await editSeat(`/api/v1/pools/${toPoolId}/members`, { method: 'POST', body: seatBody(seat) });
  }

  /** A seat leaves its Pool by its side key: the team id or the Registration id. */
  async function removeMemberFromPool(fromPoolId: string, seat: PoolSeat) {
    await editSeat(`/api/v1/pools/${fromPoolId}/members/${seat.sideId}`, { method: 'DELETE' });
  }

  async function handleDrop(toPoolId: string) {
    if (!dragging || isReadOnly || editBusy) return;
    const { seat, fromPoolId } = dragging;
    setDragging(null);
    if (fromPoolId === toPoolId) return;
    await moveMemberToPool(seat, toPoolId);
  }

  async function handleDropOnUnassigned() {
    if (!dragging || isReadOnly || editBusy) return;
    const { seat, fromPoolId } = dragging;
    setDragging(null);
    if (fromPoolId === UNASSIGNED_DROP_ID) return;
    await removeMemberFromPool(fromPoolId, seat);
  }

  async function startRename(pool: Pool) {
    setRenamingPoolId(pool.id);
    setRenameDraft(pool.name);
    setLockBanner(null);
  }

  async function saveRename(poolId: string) {
    const next = renameDraft.trim();
    if (!next) {
      setRenamingPoolId(null);
      return;
    }
    setRenameBusy(true);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/pools/${poolId}`, {
        method: 'PATCH',
        body: { name: next },
      });
      const ok = handlePoolEditResult(r, (failure) =>
        failureMessage(failure, t, t('organizer.pools.page.renameFailed')),
      );
      if (ok) {
        setPools((prev) =>
          prev ? prev.map((p) => (p.id === poolId ? { ...p, name: next } : p)) : prev,
        );
        // Another Pool may be renamed by now: that one stays open.
        setRenamingPoolId((now) => (now === poolId ? null : now));
      }
    } finally {
      setRenameBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-[110rem] px-6 py-8 lg:px-8">
      <nav
        aria-label={t('organizer.pools.page.sectionsAria')}
        className="mb-6 flex gap-1 border-b border-border"
      >
        {TABS.map((tab) => {
          const disabled =
            (tab.key === 'matches' && !poolPhaseId) ||
            (tab.key === 'standings' && !poolPhaseId) ||
            (tab.key === 'referees' && !selectedTournament);
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => !disabled && selectTab(tab.key)}
              disabled={disabled}
              title={disabled ? t('organizer.pools.tabs.disabledHint') : undefined}
              className={[
                'border-b-2 px-4 py-2 text-sm font-medium transition-colors',
                activeTab === tab.key
                  ? 'border-accent text-accent'
                  : disabled
                    ? 'border-transparent text-muted cursor-not-allowed'
                    : 'border-transparent text-foreground-secondary hover:text-foreground',
              ].join(' ')}
            >
              {t(tab.labelKey)}
            </button>
          );
        })}
      </nav>

      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <div className="flex items-center gap-2 text-sm text-muted mb-1">
            <OrgCrumb slug={slug} className="hover:text-foreground-secondary" />
            <span>/</span>
            <EventCrumb
              slug={slug}
              eventId={eventId}
              className="hover:text-foreground-secondary"
              fallback={t('organizer.phaseVisibility.breadcrumbEvent')}
            />
            <span>/</span>
            <span className={selectedTournamentObj ? 'text-muted' : 'text-foreground font-medium'}>
              {t('organizer.phaseVisibility.breadcrumbPools')}
            </span>
            {selectedTournamentObj && (
              <>
                <span>/</span>
                <span className="inline-flex items-center gap-1.5 text-foreground font-medium">
                  <TournamentColorDot color={selectedTournamentObj.color} />
                  {selectedTournamentObj.name}
                </span>
              </>
            )}
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-3xl">
            {t('organizer.phaseVisibility.poolsTitle')}
          </h1>
        </div>
        <Link
          href={`/org/${slug}/events/${eventId}/ai-assistant?type=pool_plan${selectedTournament ? `&tournamentId=${selectedTournament}` : ''}`}
          className="border border-border hover:border-border text-foreground-secondary font-medium py-2 px-4 rounded-lg text-sm transition-colors"
        >
          {t('organizer.aiAssistant.suggest')}
        </Link>
        <Link
          href={withTournament(`/org/${slug}/events/${eventId}/bracket`, selectedTournament)}
          className="border border-border hover:border-border text-foreground-secondary font-medium py-2 px-4 rounded-lg text-sm transition-colors"
        >
          {t('organizer.pools.page.toBracket')}
        </Link>
      </div>

      {/* Tournament selector — visible on every subtab so the operator
          always knows which tournament their actions apply to. */}
      {choices.usable.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {choices.usable.map((tour) => {
            const active = selectedTournament === tour.id;
            return (
              <button
                key={tour.id}
                type="button"
                onClick={() => setSelectedTournament(tour.id)}
                className={[
                  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium border transition-colors',
                  active
                    ? 'bg-accent text-accent-foreground border-accent'
                    : 'bg-surface text-foreground-secondary border-border hover:border-border',
                ].join(' ')}
              >
                <TournamentColorDot color={tour.color} />
                {tour.name}
              </button>
            );
          })}
        </div>
      )}

      {outside && (
        <div className="mb-4">
          <PhaseNotInFormat
            phase="pool"
            tournamentId={selectedTournament}
            damaged={choices.damaged(selectedTournament)}
          />
        </div>
      )}

      <RoundSwitch rounds={poolRounds} round={round} onChoose={rounds.choose} />
      {laterRound && phaseBefore && (
        <RoundBeforeWatch phaseId={phaseBefore} onChange={rounds.reload} />
      )}

      {/* Rule 8 cannot check a team's unnamed Fighters (ADR-016, 2026-11-13). Said once for the
          page, so the tabs that assign referees (Referees, per Pool; Matches, per bout) and the
          one that shows the referee verdicts all carry it. A note: it blocks nothing.
          It follows the Tournament's teams, not the loaded Pools: the tabs below read their own
          data and can staff a team Pool while the Pools load, or after their read failed, and a
          team in no Pool can only add a notice, never hide one (slice 1c-2a, call 20). Shown when
          a team is unchecked, or when the team list is not read yet or its read failed: a note
          that goes quiet because MyClash could not look is the bug. A team Tournament seats only
          teams; with no Tournament list there is no Tournament. */}
      {activeTab !== 'standings' && seatKind === 'team' && teamListUnchecked(teamList) && (
        <div className="mb-4">
          <UncheckedFightersNotice />
        </div>
      )}
      {/* A Generate or a seat edit taken whose follow of the out entrants failed (Call 27). On
          every tab: a taken Generate opens the Matches tab. */}
      {outFollowFailed && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-warning/30 bg-warning/10 px-4 py-2.5 text-sm text-warning"
        >
          {t('admin.common.outFollowFailed')}
        </div>
      )}
      <OverBlockNotice overBlock={overBlocks[view.key]} />
      {/* The teams that break a team rule (Call 23), on the tab that generates: it blocks nothing. */}
      {activeTab === 'configure' && !outside && seatKind === 'team' && (
        <TeamRulesNotice rules={selectedTournamentObj?.team_rules} list={teamList} />
      )}

      {listError && !listRead && (
        <ReadFailed message={listError} onRetry={() => setListAttempt((n) => n + 1)} />
      )}
      {/* On the tabs that show Pools; the Referees tab reads its own board. */}
      {activeTab !== 'referees' && !outside && !pools && poolsError && (
        <div className="mb-4">
          <ReadFailed message={poolsError} onRetry={() => void loadPools(selectedTournament)} />
        </div>
      )}

      {activeTab === 'configure' && !outside && (
        <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
          {/* ── Left column: banners + pool grid ────────────────────────────── */}
          <div className="space-y-4">
            {/* Notify participants — surfaced once pools exist. Phase
                visibility is no longer a separate toggle; the tournament's
                own status gates public reveal. */}
            {notifyHref && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface p-4">
                <Link href={notifyHref} className="text-sm font-semibold text-accent underline">
                  {t('organizer.phaseVisibility.notifyParticipants')}
                </Link>
              </div>
            )}

            {/* Referee verdicts (hard rule 8, ADR-016): red Impossible, amber to confirm,
                grey confirmed. Nothing to act on — nothing but grey — shows no banner. */}
            {conflicts && conflicts.conflicts.some((c) => c.level !== 'fine') && (
              <RefereeVerdictBanner conflicts={conflicts.conflicts} />
            )}
            {conflictCheckFailed && (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning"
              >
                <span>{t('organizer.pools.page.conflictsCheckFailed')}</span>
                <button
                  type="button"
                  onClick={() => void checkConflicts()}
                  className="w-fit rounded-md border border-warning/30 bg-surface px-3 py-1.5 text-xs font-semibold text-warning hover:bg-warning/10"
                >
                  {t('actions.retry')}
                </button>
              </div>
            )}

            {lockBanner && (
              <div className="rounded-lg border border-warning/30 bg-warning/10 px-4 py-2.5 text-sm text-warning">
                <strong className="font-semibold">{lockBanner}</strong>
                <span className="ml-2 text-warning">
                  {t('organizer.pools.page.lockBannerHint')}
                </span>
              </div>
            )}

            {notInFormat && (
              <PhaseNotInFormat phase={notInFormat} tournamentId={selectedTournament} />
            )}

            {error && (
              <div className="bg-danger/10 border border-danger/30 text-danger rounded-lg px-4 py-3 text-sm">
                {error}
              </div>
            )}

            <RegenerateConfirms
              askOverwrite={showForceConfirm}
              foughtAtStake={foughtAtStake}
              onCancel={() => {
                setShowForceConfirm(false);
                setFoughtAtStake(null);
              }}
              onOverwrite={() => void generate(true)}
              onDiscard={() => void generate(true, foughtAtStake ?? 0)}
            />

            {/* Pool cards with drag-drop — one pool per row, full width of
                the left column. Stacks vertically so each pool's fighter
                list reads horizontally with room for the club label. */}
            {laterRound && rounds.state && (
              <RoundNotices state={rounds.state} nameOf={names.nameOf} team={seatKind === 'team'} />
            )}
            {laterRoundUndrawn && rounds.state && (
              <PreparedPools lines={rounds.state.poolLines} timezone={event?.timezone} />
            )}
            {!laterRoundUndrawn && pools && pools.length > 0 && (
              <div className="flex flex-col gap-4">
                {pools.map((pool) => (
                  <div
                    key={pool.id}
                    className={[
                      'w-full border-2 rounded-xl p-4 transition-colors',
                      dragging ? 'border-dashed border-accent bg-accent/5' : 'border-border',
                    ].join(' ')}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => void handleDrop(pool.id)}
                  >
                    <div className="mb-3 flex items-start justify-between gap-2">
                      <div className="flex flex-1 flex-col gap-0.5 min-w-0">
                        {renamingPoolId === pool.id ? (
                          <div className="flex items-center gap-2">
                            <input
                              value={renameDraft}
                              maxLength={100}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void saveRename(pool.id);
                                if (e.key === 'Escape') setRenamingPoolId(null);
                              }}
                              // eslint-disable-next-line jsx-a11y/no-autofocus -- intentional focus of the inline rename field when it appears
                              autoFocus
                              className="flex-1 rounded-md border border-border px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                            />
                            <button
                              type="button"
                              disabled={renameBusy}
                              onClick={() => void saveRename(pool.id)}
                              className="rounded-md bg-accent px-3 py-1 text-xs font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
                            >
                              {t('organizer.pools.page.save')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingPoolId(null)}
                              className="rounded-md px-3 py-1 text-xs text-muted hover:text-foreground-secondary"
                            >
                              {t('organizer.pools.page.cancel')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void startRename(pool)}
                            disabled={isReadOnly}
                            title={t('organizer.pools.page.renameTitle')}
                            className="self-start font-bold text-foreground hover:text-accent hover:underline decoration-dotted"
                          >
                            {pool.name}
                          </button>
                        )}
                        <PoolLevel tier={pool.tier} />
                        <span className="text-xs text-muted">
                          {t(pool.members.length === 1 ? words.countOne : words.countMany, {
                            count: pool.members.length,
                          })}
                        </span>
                      </div>
                      <RowActionButton
                        variant="danger"
                        onClick={() => setPendingDeletePoolId(pool.id)}
                        disabled={lifecycleBusy || renamingPoolId === pool.id || isReadOnly}
                        title={t('organizer.pools.page.deletePoolTitle')}
                      >
                        {t('organizer.pools.page.delete')}
                      </RowActionButton>
                    </div>
                    {/* Inline chip layout — fighters flow left-to-right and
                        wrap to the next line when the row is full. Same
                        info density as the previous vertical stack; just
                        denser horizontally. The per-chip name max-width
                        keeps a pathological 40-char name from pushing the
                        seed/HEMA badges off-screen. */}
                    <div className="flex flex-wrap gap-1.5">
                      {pool.members.map((m) => (
                        <div
                          key={m.sideId}
                          draggable={!isReadOnly && !editBusy}
                          onDragStart={() => setDragging({ seat: m, fromPoolId: pool.id })}
                          onDragEnd={() => setDragging(null)}
                          className="group inline-flex items-center gap-1.5 max-w-full bg-surface border border-border rounded-lg px-2 py-1 text-sm cursor-grab active:cursor-grabbing hover:border-border transition-colors"
                        >
                          <TournamentColorDot color={m.colour} />
                          <span className="font-medium text-foreground truncate max-w-[12rem]">
                            {nameOrUnknown(m.name, 'fighter', t)}
                          </span>
                          {m.clubLabel && (
                            <span className="text-muted text-xs truncate max-w-[8rem]">
                              {m.clubLabel}
                            </span>
                          )}
                          {m.hemaWeightedRating !== null && (
                            <span
                              className="rounded-full bg-gold/10 px-2 py-0.5 text-[11px] font-bold text-gold-text"
                              title={t(ratingTitleKey(m.kind))}
                            >
                              {m.hemaWeightedRating.toFixed(1)}
                            </span>
                          )}
                          <span className="rounded-full bg-border px-2 py-0.5 text-[11px] font-semibold text-foreground-secondary">
                            #{m.seed}
                          </span>
                          <button
                            type="button"
                            disabled={editBusy || isReadOnly}
                            onClick={() => void removeMemberFromPool(pool.id, m)}
                            title={t('organizer.pools.page.moveToUnassignedTitle')}
                            className="opacity-0 group-hover:opacity-100 transition-opacity rounded p-0.5 text-muted hover:bg-danger/10 hover:text-danger disabled:opacity-30"
                          >
                            ×
                          </button>
                          {laterRound && (
                            <ReserveButton
                              poolId={pool.id}
                              entrantId={m.sideId}
                              name={nameOrUnknown(m.name, 'fighter', t)}
                              team={seatKind === 'team'}
                              disabled={isReadOnly || editBusy}
                              said={view.said}
                              onChanged={roundChanged}
                            />
                          )}
                        </div>
                      ))}
                      {pool.members.length === 0 && (
                        <p className="text-xs text-muted italic">{t(words.dropHere)}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {selectedTournament && !pools && !poolsError && (
              <p className="text-sm text-muted">{t('common.loading')}</p>
            )}
            {(selectedTournament ? pools?.length === 0 && !laterRoundUndrawn : listRead) &&
              !generating && (
                <div className="text-center py-16 border-2 border-dashed border-border rounded-xl">
                  <p className="text-muted text-sm">{t('organizer.pools.page.emptyPools')}</p>
                </div>
              )}
          </div>

          {/* ── Right sidebar: config form + constraints + lifecycle ─────────── */}
          <aside className="sticky top-6 self-start space-y-4 rounded-lg border border-border bg-surface p-4">
            {laterRound ? (
              rounds.state && (
                // A panel per view: its picks, its question and its warning are of one round.
                <RoundPanel
                  key={view.key}
                  page={{ view, onChanged: roundChanged, onOverBlock: keepOverBlock }}
                  tournamentId={selectedTournament}
                  state={rounds.state}
                  drawnAt={poolsRead?.rounds.find((r) => r.round === round)?.drawnAt ?? null}
                  readOnly={isReadOnly}
                  team={seatKind === 'team'}
                  names={names}
                />
              )
            ) : (
              <>
                {/* Basic config: sizing mode + count/size stepper */}
                <div>
                  <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">
                    {t('organizer.pools.page.configTitle')}
                  </h2>

                  {/* Mode toggle */}
                  <div className="mb-3">
                    <p className="text-xs font-medium text-foreground-secondary mb-2">
                      {t('organizer.pools.page.sizingLabel')}
                    </p>
                    <div className="flex flex-col gap-1.5">
                      <button
                        onClick={() => setMode('targetSize')}
                        title={t('organizer.pools.page.modeTargetSizeTitle')}
                        className={[
                          'px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors text-left',
                          mode === 'targetSize'
                            ? 'bg-accent text-accent-foreground border-accent'
                            : 'bg-surface text-foreground-secondary border-border',
                        ].join(' ')}
                      >
                        {t('organizer.pools.page.modeTargetSize')}
                      </button>
                      <button
                        onClick={() => setMode('poolCount')}
                        title={t('organizer.pools.page.modePoolCountTitle')}
                        className={[
                          'px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors text-left',
                          mode === 'poolCount'
                            ? 'bg-accent text-accent-foreground border-accent'
                            : 'bg-surface text-foreground-secondary border-border',
                        ].join(' ')}
                      >
                        {t('organizer.pools.page.modePoolCount')}
                      </button>
                    </div>
                  </div>

                  {/* Value stepper */}
                  <div>
                    <p className="text-xs font-medium text-foreground-secondary mb-2">
                      {mode === 'targetSize'
                        ? t(words.perPool)
                        : t('organizer.pools.page.numberOfPools')}
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() =>
                          mode === 'targetSize'
                            ? setTargetSize((v) => Math.max(POOL_SIZES.min, v - 1))
                            : setPoolCount((v) => Math.max(1, v - 1))
                        }
                        className="w-8 h-8 rounded-lg border border-border text-foreground-secondary hover:bg-background font-bold"
                      >
                        −
                      </button>
                      <span className="text-lg font-bold w-8 text-center">
                        {mode === 'targetSize' ? targetSize : poolCount}
                      </span>
                      <button
                        onClick={() =>
                          mode === 'targetSize'
                            ? setTargetSize((v) => Math.min(POOL_SIZES.max, v + 1))
                            : setPoolCount((v) => v + 1)
                        }
                        className="w-8 h-8 rounded-lg border border-border text-foreground-secondary hover:bg-background font-bold"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  {/* Preview line */}
                  {selectedTournament && pools && !existingPhase && !unassignedError && (
                    <p className="mt-3 text-xs text-muted">
                      {(() => {
                        const fighters = unassigned.length;
                        const count =
                          mode === 'poolCount'
                            ? Math.max(1, poolCount)
                            : Math.max(1, Math.ceil((fighters || 1) / Math.max(1, targetSize)));
                        if (fighters === 0) {
                          return t(count > 1 ? words.previewEmptyMany : words.previewEmptyOne, {
                            count,
                          });
                        }
                        const avg = Math.round(fighters / count);
                        return t(count > 1 ? words.previewMany : words.previewOne, {
                          count,
                          avg,
                          total: fighters,
                        });
                      })()}
                    </p>
                  )}
                </div>

                {/* Constraints section: pool generation constraints */}
                <div className="space-y-3 border-t border-border pt-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                    {t('organizer.pools.configure.constraints')}
                  </h3>

                  {/* A team has no club: its Pools are spread by seed, by rating or drawn. */}
                  {seatKind === 'team' ? (
                    <TeamSpreadChoice value={teamSpread} onChange={setTeamSpread} />
                  ) : (
                    <>
                      <label className="flex items-center justify-between gap-2 text-sm">
                        <span className="flex items-center">
                          {t('organizer.pools.configure.schoolSeparation')}
                          <HelpTooltip
                            text={t('organizer.pools.configure.help.schoolSeparation')}
                          />
                        </span>
                        <input
                          type="checkbox"
                          checked={schoolSep}
                          onChange={(e) => setSchoolSep(e.target.checked)}
                        />
                      </label>

                      <label className="flex items-center justify-between gap-2 text-sm">
                        <span className="flex items-center">
                          {t('organizer.pools.configure.skillBalance')}
                          <HelpTooltip text={t('organizer.pools.configure.help.skillBalance')} />
                        </span>
                        <input
                          type="checkbox"
                          checked={skillBalance}
                          onChange={(e) => setSkillBalance(e.target.checked)}
                        />
                      </label>
                    </>
                  )}
                </div>

                {/* Lifecycle actions */}
                <div className="space-y-2 border-t border-border pt-4">
                  <button
                    onClick={() => void generate(false)}
                    disabled={generating || !selectedTournament || !pools || isReadOnly}
                    title={isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
                    className="w-full bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-foreground font-semibold py-2 px-5 rounded-lg text-sm transition-colors"
                  >
                    {generating
                      ? t('organizer.pools.page.generating')
                      : existingPhase
                        ? t('organizer.pools.page.regenerate')
                        : pools && unassigned.length === 0 && !unassignedError
                          ? t('organizer.pools.page.generateEmpty')
                          : t('organizer.pools.page.generateButton')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void addEmptyPool()}
                    disabled={lifecycleBusy || !selectedTournament || !pools || isReadOnly}
                    className="w-full rounded-lg border border-border bg-surface px-4 py-2 text-sm font-semibold text-foreground-secondary hover:bg-background disabled:opacity-50 transition-colors"
                  >
                    {t('organizer.pools.page.addEmptyPool')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDeleteAll(true)}
                    disabled={
                      lifecycleBusy || !existingPhase || !selectedTournament || !pools || isReadOnly
                    }
                    className="w-full rounded-lg border border-danger/30 bg-danger/10 px-4 py-2 text-sm font-semibold text-danger hover:bg-danger/20 disabled:opacity-50 transition-colors"
                  >
                    {t('organizer.pools.page.deleteAllButton')}
                  </button>
                  {existingPhase && (
                    <Link
                      href={`/org/${slug}/events/${eventId}/referees#assignments`}
                      className="block w-full rounded-lg border border-border bg-surface px-4 py-2 text-center text-sm font-semibold text-foreground-secondary hover:bg-background transition-colors"
                    >
                      {t('organizer.pools.page.assignReferees')}
                    </Link>
                  )}
                </div>
              </>
            )}

            {/* Unassigned fighters bucket — moved into the right rail so
                it stays reachable as you scroll through pools (the rail
                is sticky). Chips stack one per row to fit the 280 px
                column; the list caps at 40vh and scrolls so the
                lifecycle actions above remain visible. */}
            {!laterRoundUndrawn && pools && pools.length > 0 && (
              <div
                className={[
                  'rounded-xl border-2 p-3 transition-colors',
                  dragging
                    ? 'border-dashed border-accent bg-accent/5'
                    : 'border-border bg-background',
                ].join(' ')}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => void handleDropOnUnassigned()}
              >
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                    {t('organizer.pools.page.unassignedTitle')}
                  </h3>
                  {!unassignedError && (
                    <span className="text-xs text-muted">{unassigned.length}</span>
                  )}
                </div>
                {unassignedError && (
                  <ReadFailed
                    message={unassignedError}
                    onRetry={() => void loadPools(selectedTournament)}
                  />
                )}
                {unassigned.length === 0 && unassignedError ? null : unassigned.length === 0 ? (
                  <p className="text-xs text-muted italic">{t(words.unassignedEmpty)}</p>
                ) : (
                  <div className="flex max-h-[40vh] flex-col gap-1.5 overflow-y-auto">
                    {unassigned.map((u) => (
                      <div
                        key={u.sideId}
                        draggable={!isReadOnly && !editBusy}
                        onDragStart={() => setDragging({ seat: u, fromPoolId: UNASSIGNED_DROP_ID })}
                        onDragEnd={() => setDragging(null)}
                        className="flex items-center justify-between gap-2 bg-surface border border-border rounded-lg px-2 py-1 text-sm cursor-grab active:cursor-grabbing hover:border-border"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
                          <TournamentColorDot color={u.colour} />
                          <span className="font-medium text-foreground">
                            {nameOrUnknown(u.name, 'fighter', t)}
                          </span>
                          {u.clubLabel && (
                            <span className="text-muted text-xs ml-1.5">{u.clubLabel}</span>
                          )}
                          {u.wentOn === false && (
                            <span className="ml-1.5 text-xs text-warning">
                              {t('organizer.pools.rounds.didNotGoOn')}
                            </span>
                          )}
                        </div>
                        {u.hemaWeightedRating !== null && (
                          <span
                            className="ml-1 rounded-full bg-gold/10 px-1.5 py-0.5 text-[11px] font-bold text-gold-text shrink-0"
                            title={t(ratingTitleKey(u.kind))}
                          >
                            {u.hemaWeightedRating.toFixed(1)}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </aside>
        </div>
      )}

      {activeTab === 'matches' && poolPhaseId && (
        <MatchesTab
          // One view, one table: a failed read keeps the last rows of ITS Tournament only.
          key={view.key}
          tournamentId={selectedTournament}
          poolPhaseId={poolPhaseId}
          round={round}
          slug={slug}
          eventId={eventId}
          isReadOnly={isReadOnly}
        />
      )}

      {activeTab === 'standings' && poolPhaseId && (
        <StandingsTab
          key={view.key}
          tournamentId={selectedTournament}
          poolPhaseId={poolPhaseId}
          teams={seatKind === 'team'}
          {...(poolRounds > 1 ? { round } : {})}
        />
      )}

      {activeTab === 'referees' && selectedTournament && (
        <RefereesTab
          eventId={eventId}
          tournamentId={selectedTournament}
          round={round}
          isReadOnly={isReadOnly}
          uncheckedSaidAbove={seatKind === 'team'}
        />
      )}

      <ConfirmDialog
        cancelLabel={t('actions.cancel')}
        open={pendingDeletePoolId !== null}
        title={t('organizer.pools.page.deletePoolConfirmTitle')}
        description={(() => {
          const p = (pools ?? []).find((x) => x.id === pendingDeletePoolId);
          if (!p) return t('organizer.pools.page.deletePoolFallbackDesc');
          return t('organizer.pools.page.deletePoolDesc', {
            name: p.name,
            count: p.members.length,
          });
        })()}
        confirmLabel={t('organizer.pools.page.deletePoolConfirmTitle')}
        danger
        busy={lifecycleBusy}
        onCancel={() => setPendingDeletePoolId(null)}
        onConfirm={() => void confirmDeleteOne()}
      />

      <ConfirmDialog
        cancelLabel={t('actions.cancel')}
        open={pendingDeleteAll}
        title={t('organizer.pools.page.deleteAllButton')}
        description={t('organizer.pools.page.deleteAllDesc')}
        confirmLabel={t('organizer.pools.page.deleteAllConfirm')}
        danger
        busy={lifecycleBusy}
        onCancel={() => setPendingDeleteAll(false)}
        onConfirm={() => void confirmDeleteAll()}
      />
    </main>
  );
}
