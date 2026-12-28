'use client';

/**
 * Bracket management — T-704 / auto-advance
 * Route: /org/[slug]/events/[eventId]/bracket
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { EventCrumb, OrgCrumb } from '@/components/Crumbs';
import {
  BracketView,
  HelpTooltip,
  MedalPodium,
  Modal,
  TeamChip,
  TournamentColorDot,
  fuzzyMatch,
  nameOrUnknown,
  type BracketSlotData,
  type BracketConfig,
  type ColorToken,
  type PodiumData,
} from '@myclash/ui';
import { resolveMatchWinner } from '@myclash/types';
import type { TournamentBracketSlotWire } from '@myclash/types/bracket-side';
import {
  BRACKET_SIZE_CHOICES,
  bracketTypeOf,
  type PhaseType,
} from '@myclash/types/tournament-format';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { rulesetHelp } from '@/components/rulesets/rulesetHelp';
import { useI18n } from '@myclash/next-i18n/client';
import { useEventStatus } from '../_hooks/useEventStatus';
import { RefereesTab as BracketRefereesTab } from './_tabs/RefereesTab';
import { buildMatchScoringHref, STAFF_APP_PREFIX } from '../pools/_tabs/build-scoring-href';
import { parseSideColors } from '../pools/_tabs/parse-side-colors';
import { seatKindOf } from '../pools/pool-seats';
import {
  bracketWords,
  offeredStrategies,
  offeredValue,
  slotForfeitingSide,
  slotOverrideBody,
  strategyLabelKey,
  type SeedingStrategy,
} from './bracket-kind';
import { isFault, type CutShortForfeit } from './cut-short-forfeit';
import { diffRoleAssignments } from './diff-role-assignments';
import { seedingDriftBanner, type SeedingDrift } from './seeding-drift-banner';
import { countPlayedMatches } from './regenerate-impact';
import { deriveDoubleElimPodium } from './derive-de-podium';
import { LevelSeatsDialog, levelTiesOf, type LevelTie } from './LevelSeatsDialog';
import { PoolBoutsLeft } from './PoolBoutsLeft';
import { slotFromMatchRow, type IncomingMatchRow } from './slot-from-match-row';
import {
  DoubleElimPodiumOptions,
  podiumFromBracket,
  podiumPayload,
  type PodiumOptionsValue,
} from './DoubleElimPodiumOptions';
import { apiRequest, failureCode, failureMessage, type ApiFailure } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { slotRoleName } from '@/lib/referee-role-name';
import { withTournament } from '@/lib/tournament-choice';
import { useTournamentChoice } from '@/hooks/useTournamentChoice';
import { correctionFailureMessage } from '@/lib/correction-refusal';
import { discardFailureMessage, foughtBoutsAtStake } from '@/lib/discard-refusal';
import { kindRefusal } from '@/lib/named-refusal';
import { phaseNotInFormat } from '@/lib/phase-not-in-format';
import { pageFormat, phaseChoices } from '@/lib/tournaments-using';
import { PhaseNotInFormat } from '@/components/PhaseNotInFormat';
import { ReadFailed } from '@/components/ReadFailed';
import { OverBlockNotice, type OverBlock } from '@/components/OverBlockNotice';
import { fillGateRefusal } from '@/lib/fill-gate-refusal';
import { FoughtBoutsConfirm, RegenerateConfirm, type FoughtAsk } from './DiscardConfirms';
import { RefereeRefusalNotice } from '@/components/RefereeRefusalNotice';
import { assignFailureText, type RefereeRefusal } from '@/lib/referee-reasons';
import { saveRoleChanges } from './save-role-changes';
import { UncheckedFightersNotice } from '@/components/UncheckedFightersNotice';
import { boutTeamsUnchecked, useTeamList } from '../teams/useTeams';
import { TeamRulesNotice } from '../teams/_components/TeamRulesNotice';

interface Tournament {
  id: string;
  name: string;
  color?: string | null;
  entrant_kind?: string | null;
  team_rules?: unknown;
  /** Its format (S3): the bracket's type, its starting size, "Seed from Swiss". */
  format_json?: unknown;
}

interface BracketResult {
  phaseId: string;
  phaseType?: string;
  bracketSize: number;
  fighterCount: number;
  byeCount: number;
  playInMatchCount?: number;
  hasPlayInRound?: boolean;
  rounds: number;
  wbRounds?: number | null;
  lbRounds?: number | null;
  autoAdvance?: boolean;
  grandFinalReset?: boolean;
  secondChanceTarget?: 'gold' | 'bronze';
  bronzeMatch?: boolean;
  repechageEntrySize?: number | null;
  repechageEntryRound?: number | null;
  seedingStrategy?: string;
  /** The last fill's choice, which the next automatic re-fill reuses; null: never filled. */
  populateSeedingMode: 'overall' | 'by-pool-place' | null;
  bronzeSlotId?: string | null;
  totalSlots: number;
  /** The slots as the bracket read declares them. */
  slots: TournamentBracketSlotWire[];
  /**
   * `true` when every pool of this tournament reports
   * `status === 'completed'`, OR when the tournament has no pool
   * phase at all (straight-to-bracket). Mirrors the server-side
   * gate `populateBracket` enforces, so the auto-populate button
   * can disable + warn before the click instead of catching a 409
   * after. Null when the API could not read the standings: not known
   * (0313), never "finished".
   */
  poolsCompleted?: boolean | null;
  /**
   * Whether this tournament has a pool phase configured at all.
   * When false, populateBracket falls through to the
   * registration-seed branch — the FE shows a confirm dialog
   * before that click so the operator doesn't accidentally seed
   * from the registration list when they expected pools to drive
   * the bracket.
   */
  hasPoolPhase?: boolean;
  /**
   * Whether the R1 slots still hold the fighters the standings would put
   * there. Optional so a response from a deploy without it simply renders no
   * banner. Four states, not a boolean — see `seeding-drift-banner.ts`.
   */
  seedingDrift?: SeedingDrift;
  /** The first-round places that hold nobody once a fill has run (Call 12); 0 before. */
  emptySeats?: number;
}

interface OverrideModalState {
  slotId: string;
  /** The slot's scheduled match (null when fighters aren't placed yet) — gates
   *  the Lice + referee controls, which act on the match. */
  matchId: string | null;
  /**
   * Tri-state values, one per side (`slotOverrideBody` names the field by the kind):
   *   - undefined: untouched in this modal session, omitted from the PATCH.
   *   - null: explicit clear.
   *   - string: the Registration or the team to assign.
   */
  sideAId: string | null | undefined;
  sideBId: string | null | undefined;
  /** Editable lice, initialised to the match's current lice (null = none). */
  liceId: string | null;
  /** Roles the operator changed: role → person id (null = clear). */
  roleChanges: Record<string, string | null>;
}

/**
 * One entrant of the override picker: a Registration of an individual Tournament
 * (/tournaments/:id/registrations, which also returns `persons` and
 * `global_persons` embeds; we project just the bits the picker renders), or a
 * team of a team Tournament (/tournaments/:id/teams).
 */
interface PickerEntrant {
  id: string;
  displayName: string;
  bibNumber: number | null;
  /** A team's colour name; a Fighter has none. */
  colour: string | null;
}

interface EventLice {
  id: string;
  name: string;
}

/** Minimal slice of the referee assignment board the bracket edit modal needs:
 *  per-match role slots with their current assignee + candidate referees. */
interface RefBoardCandidate {
  personId: string | null;
  displayName: string;
}
interface RefBoardRoleSlot {
  role: string;
  displayName: string | null;
  allowedSkillIds: string[];
  assignment: { personId: string | null; displayName: string } | null;
  candidates: {
    recommended: RefBoardCandidate[];
    warning: RefBoardCandidate[];
    blocked: RefBoardCandidate[];
  };
}
interface RefBoardPool {
  /** One entry for a bracket/finals unit; a whole (round × piste) for Swiss. */
  matchIds?: string[];
  roleSlots: RefBoardRoleSlot[];
}
interface RefBoard {
  pools: RefBoardPool[];
}

/** Event referee skills — id → operator-given name, used to label role slots
 *  with a human name instead of the raw skill id. */
interface RefereeSkill {
  id: string;
  name: string | null;
  color?: string | null;
}

const MAX_BRACKET_SIZE = 128;

// ── R5: tab shell ─────────────────────────────────────────────────────────────
// The bracket page was historically a flat layout. R5 adds a `Referees`
// tab next to the existing bracket UI so operators can staff bracket /
// finals matches in-context. The bracket grid + all its modals live
// under the 'bracket' tab; the new RefereesTab consumes the assignment
// board filtered to this tournament's bracket matches.

type BracketTabKey = 'bracket' | 'referees';

const BRACKET_TABS: Array<{ key: BracketTabKey; labelKey: string }> = [
  { key: 'bracket', labelKey: 'organizer.bracketPage.tabs.bracket' },
  { key: 'referees', labelKey: 'organizer.bracketPage.tabs.referees' },
];

function readBracketHashTab(): BracketTabKey {
  if (typeof window === 'undefined') return 'bracket';
  const hash = window.location.hash.replace('#', '');
  return BRACKET_TABS.find((tab) => tab.key === hash)?.key ?? 'bracket';
}

export default function BracketPage() {
  const params = useParams<{ slug: string; eventId: string }>();
  const { slug, eventId } = params;
  const apiUrl = getPublicApiUrl();
  const { t } = useI18n();
  const { isReadOnly } = useEventStatus(eventId);

  // ── R5: tab state ─────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<BracketTabKey>('bracket');
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read initial tab from the URL hash on mount
    setActiveTab(readBracketHashTab());
    function onHash() {
      setActiveTab(readBracketHashTab());
    }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  function selectTab(key: BracketTabKey) {
    // eslint-disable-next-line react-hooks/immutability -- navigating via the URL hash is an intentional external side effect
    window.location.hash = `#${key}`;
  }

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [listRead, setListRead] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [listAttempt, setListAttempt] = useState(0);
  // Nothing is read for a Tournament before the list says the Event holds it.
  // Ruling 67: the picker offers the Tournaments whose format has a bracket; one a link names
  // without it opens too, and the page says so instead of offering its buttons.
  const linked = useSearchParams().get('tournamentId');
  const choices = phaseChoices(tournaments, 'bracket', linked);
  const [selectedTournament, setSelectedTournament] = useTournamentChoice(eventId, choices.ids);
  const outside = choices.outside(selectedTournament);
  // A team Tournament takes teams: single elimination, no rating seed (call 3 of slice 1c-1).
  // The choice is made from the list, so the kind is known once a Tournament is chosen.
  const selectedRow = tournaments.find((tour) => tour.id === selectedTournament) ?? null;
  const entrantKind = seatKindOf(selectedRow);
  const words = bracketWords(entrantKind);
  // Its format (S3): the bracket's type is the format's, and "Seed from Swiss" follows a Swiss start.
  const format = pageFormat(selectedRow?.format_json);
  const strategies = offeredStrategies(format);
  const phaseType = bracketTypeOf(format);
  // The teams of a team Tournament: the override picker lists them, and the crew editor says when
  // MyClash cannot check a bout's teams. It follows the chosen Tournament (null: no read).
  const teamList = useTeamList(entrantKind === 'team' ? selectedTournament : null);
  const [bracket, setBracket] = useState<BracketResult | null>(null);
  const [bracketPhaseId, setBracketPhaseId] = useState<string | null>(null);
  const [existingBracket, setExistingBracket] = useState(false);
  // "No bracket yet", and Generate under it, need an answer that says so: one that did not come
  // may hide a bracket, and a second one would be made.
  const [bracketRead, setBracketRead] = useState(false);
  const [bracketError, setBracketError] = useState<string | null>(null);
  const [redColor, setRedColor] = useState<ColorToken>('red');
  const [blueColor, setBlueColor] = useState<ColorToken>('blue');
  const [tournamentWeapon, setTournamentWeapon] = useState<string | null>(null);

  // Config
  const [qualifyCount, setQualifyCount] = useState<number | ''>('');
  // The entrants still in, read while no bracket exists; null: not read, or the read failed.
  const [entrantsIn, setEntrantsIn] = useState<number | null>(null);
  // The size picked here, kept with its Tournament: another starts from its own format's (S3).
  const [sizePick, setSizePick] = useState<{ tournamentId: string; size: number | '' } | null>(
    null,
  );
  const bracketSize =
    sizePick?.tournamentId === selectedTournament ? sizePick.size : (format.bracketSize ?? '');
  const setBracketSize = (size: number | '') =>
    setSizePick({ tournamentId: selectedTournament, size });
  const [pickedStrategy, setSeedingStrategy] = useState<SeedingStrategy>('snake');
  // What the generate dialog shows and sends: a hidden option is not sent.
  const seedingStrategy = offeredValue(pickedStrategy, strategies);
  // The phase the format does not run, said with its Format tab (S3); null: none refused.
  const [notInFormat, setNotInFormat] = useState<PhaseType | null>(null);
  /** The warning at the last Generate (ruling 76), kept with its Tournament. */
  const [overBlock, setOverBlock] = useState<{ tournamentId: string; over: OverBlock } | null>(
    null,
  );
  // Double-elim podium model. `grandFinalReset` lives in here rather than as a
  // standalone flag because it is only meaningful in gold mode — the API
  // rejects the pairing, so the form has to hold them together.
  const [newPodium, setNewPodium] = useState<PodiumOptionsValue>({
    secondChanceTarget: 'gold',
    grandFinalReset: false,
    bronzeMatch: true,
    repechageEntrySize: null,
  });

  // Override modal
  const [overrideModal, setOverrideModal] = useState<OverrideModalState | null>(null);
  const [overriding, setOverriding] = useState(false);
  const [overrideError, setOverrideError] = useState<string | null>(null);
  // A role change the one checker refused (ADR-016); `confirmed` = the roles already confirmed.
  const [overrideRefusal, setOverrideRefusal] = useState<{
    role: string;
    refusal: RefereeRefusal;
    confirmed: string[];
  } | null>(null);

  // Inline forfeit modal — opened from the WO chip on a bracket card.
  // Posts to /matches/:id/forfeit so the operator doesn't have to leave
  // the bracket page for the common "Red couldn't make it" case.
  type ForfeitReason =
    'voluntary' | 'no_show' | 'injury' | 'black_card_1' | 'black_card_2' | 'conduct_violation';
  // Forfeit draft — lives inside the ✎ edit modal (no separate forfeit modal).
  const [forfeitSide, setForfeitSide] = useState<'red' | 'blue' | null>(null);
  const [forfeitReason, setForfeitReason] = useState<ForfeitReason>('voluntary');
  const [forfeitBusy, setForfeitBusy] = useState(false);
  const [forfeitError, setForfeitError] = useState<string | null>(null);
  // Kept while the dialog is open: the live channel can complete the bout before the fault is
  // answered, and the section is then the only way to press again.
  const [cutShort, setCutShort] = useState<CutShortForfeit | null>(null);

  function resetForfeitDraft() {
    setForfeitSide(null);
    setForfeitReason('voluntary');
    setForfeitError(null);
    setCutShort(null);
  }

  async function submitForfeit() {
    const matchId = overrideModal?.matchId;
    if (!matchId || !forfeitSide) return;
    const slot = bracket?.slots.find((s) => s.id === overrideModal.slotId);
    // The side's Registration, or its team (`forfeitingTeamId`).
    const entrant =
      cutShort?.side === forfeitSide
        ? cutShort.entrant
        : (slot ? slotForfeitingSide(slot, forfeitSide) : null)?.body;
    if (!entrant) {
      setForfeitError(t('admin.common.sideNoEntrantYet'));
      return;
    }
    const name = forfeitNameOf(slot ?? null, forfeitSide);
    setForfeitBusy(true);
    setForfeitError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/matches/${matchId}/forfeit`, {
        method: 'POST',
        body: { ...entrant, reason: forfeitReason },
      });
      if (!r.ok) {
        setCutShort(isFault(r) ? { side: forfeitSide, entrant, name } : null);
        // A forfeit is refused by the engine's own rule — the bout is already
        // scored, the void is narrower than this — and that sentence used to be
        // replaced by the invented line "HTTP 409".
        setForfeitError(correctionFailureMessage(r, t, t('admin.common.forfeitFailed')));
        return;
      }
      resetForfeitDraft();
      setOverrideModal(null);
      setPickerFilter('');
      refreshBracket();
    } finally {
      setForfeitBusy(false);
    }
  }
  /** Who a side of the forfeit section names: after a press cut short, the entrant it named. */
  function forfeitNameOf(slot: TournamentBracketSlotWire | null, side: 'red' | 'blue') {
    if (cutShort?.side === side) return cutShort.name;
    return (side === 'red' ? slot?.redFighterName : slot?.blueFighterName) ?? null;
  }
  /**
   * Registrations for the picker inside the override modal. Loaded once
   * per selected tournament so opening the modal is instant and we
   * don't double-fetch when a row is reassigned.
   */
  const [pickerEntrants, setPickerEntrants] = useState<PickerEntrant[]>([]);
  const [entrantsError, setEntrantsError] = useState<string | null>(null);
  // Event lices (drives the lice pill on each fight + the edit-modal dropdown)
  // and the referee assignment board (per-match role slots for the modal).
  const [lices, setLices] = useState<EventLice[]>([]);
  const [refereeBoard, setRefereeBoard] = useState<RefBoard | null>(null);
  const [refereeSkills, setRefereeSkills] = useState<RefereeSkill[]>([]);
  const [pickerFilter, setPickerFilter] = useState('');

  // Configuration card (post-generation edit)
  const [editPodium, setEditPodium] = useState<PodiumOptionsValue>({
    secondChanceTarget: 'gold',
    grandFinalReset: false,
    bronzeMatch: true,
    repechageEntrySize: null,
  });
  // The saved podium the form last took. The bracket is re-read every 30 s even
  // while the channel is up (ruling 110a); a re-read must not wipe a toggle the
  // operator has not saved yet, so the form follows the server only when the
  // SAVED value itself changes.
  const savedPodiumRef = useRef<string | null>(null);
  // The saved fill choice the fill form last took, by the same rule (Race 2).
  const savedPopulateRef = useRef<string | null>(null);
  const [configSaving, setConfigSaving] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  // Re-seed modal
  const [reseedOpen, setReseedOpen] = useState(false);
  const [pickedReseedStrategy, setReseedStrategy] = useState<SeedingStrategy>('snake');
  const reseedStrategy = offeredValue(pickedReseedStrategy, strategies);
  const [reseedRunning, setReseedRunning] = useState(false);
  const [reseedError, setReseedError] = useState<string | null>(null);
  const [reseedMessage, setReseedMessage] = useState<string | null>(null);

  // UI state
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Auto-populate bracket: seeds R1 from pool standings (or registration
  // seed when no pool phase exists). Gated server-side on pool completion.
  const [populating, setPopulating] = useState(false);
  const [populateMode, setPopulateMode] = useState<'overall' | 'by-pool-place'>('overall');
  const [populateMessage, setPopulateMessage] = useState<string | null>(null);
  /** Entrants level at the last seat stopped a fill or a reseed; `again` presses it once answered. */
  const [levelAsk, setLevelAsk] = useState<{ ties: LevelTie[]; again: () => void } | null>(null);
  // Confirm dialog state for the "no pool phase → registration seed
  // fallback" path. The BE happily seeds from registration order in
  // this case, but the operator might have expected pool standings to
  // drive the bracket; pop a confirm before submitting so they don't
  // mis-seed silently.
  const [showSeedFallbackConfirm, setShowSeedFallbackConfirm] = useState(false);
  const [showForceConfirm, setShowForceConfirm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [foughtAsk, setFoughtAsk] = useState<FoughtAsk | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [bracketRefreshKey, setBracketRefreshKey] = useState(0);

  const refreshBracket = useCallback(() => setBracketRefreshKey((k) => k + 1), []);

  // Derived in render: which warning (if any) the seeding state earns, and in
  // which order its remedies must be read.
  const driftBanner = seedingDriftBanner(bracket?.seedingDrift);
  // How much of this bracket has actually been fought — what the regenerate
  // and delete confirmations never said.
  const playedMatchCount = countPlayedMatches(bracket?.slots);

  // ── Load tournaments ────────────────────────────────────────────────────────

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Tournament[]>(apiUrl, `/api/v1/events/${eventId}/tournaments`, {
      signal: controller.signal,
    }).then((r) => {
      setListError(r.ok ? null : failureMessage(r, t, t('organizer.tournaments.loadError')));
      if (!r.ok) return;
      setTournaments(r.data);
      setListRead(true);
    });
    return () => controller.abort();
  }, [eventId, apiUrl, t, listAttempt]);

  // ── Load tournament side colors ─────────────────────────────────────────────

  useEffect(() => {
    if (!selectedTournament) return;
    const controller = new AbortController();
    // Silent: the board falls back to the default side colours and no weapon
    // label, which is also what a tournament that carries neither renders.
    void apiRequest<{ weapon?: string | null }>(
      apiUrl,
      `/api/v1/tournaments/${selectedTournament}`,
      { signal: controller.signal },
    ).then((r) => {
      if (!r.ok) return;
      setTournamentWeapon(r.data.weapon ?? null);
      // The row's own colours, through their one reader (it read `scoring_config`, a key the
      // row does not hold, so the board always drew red and blue).
      const sides = parseSideColors(r.data);
      setRedColor(sides.red as ColorToken);
      setBlueColor(sides.blue as ColorToken);
    });
    return () => controller.abort();
  }, [selectedTournament, apiUrl]);

  // ── Clear tournament-scoped state on switch ─────────────────────────────────
  // Without this, the previous tournament's bracket / weapon / side
  // colors linger on screen when the operator switches to a tournament
  // that has no bracket yet (or while the new fetch is in flight). The
  // load effects below then populate from fresh data; a slow or empty
  // fetch correctly leaves the "Configure your bracket" state visible.
  // Kept as a SEPARATE effect (deps: [selectedTournament] only) so a
  // manual refresh / reseed via bracketRefreshKey doesn't flash the
  // bracket to empty before reloading.
  useEffect(() => {
    if (!selectedTournament) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset bracket-derived state when the selected tournament changes
    setBracket(null);
    setBracketPhaseId(null);
    setExistingBracket(false);
    setBracketRead(false);
    setBracketError(null);
    // The entrants of the last Tournament are not this one's.
    setPickerEntrants([]);
    setEntrantsError(null);
    setEditPodium(podiumFromBracket({}));
    savedPodiumRef.current = null;
    // So Tournament B takes its own stored fill choice, even one equal to A's.
    savedPopulateRef.current = null;
    setEntrantsIn(null);
    setTournamentWeapon(null);
    setRedColor('red');
    setBlueColor('blue');
    setNotInFormat(null);
  }, [selectedTournament]);

  // ── Load existing bracket ───────────────────────────────────────────────────

  useEffect(() => {
    if (!selectedTournament) return;
    const controller = new AbortController();
    // A re-read that fails keeps the bracket on screen: `bracketError` shows only before a first answer.
    void apiRequest<BracketResult | null>(
      apiUrl,
      `/api/v1/tournaments/${selectedTournament}/bracket`,
      { signal: controller.signal },
    ).then((r) => {
      setBracketError(r.ok ? null : failureMessage(r, t, t('organizer.bracketPage.loadFailed')));
      if (!r.ok) return;
      setBracketRead(true);
      const data = r.data;
      if (data && data.slots?.length > 0) {
        setBracket(data);
        setBracketPhaseId(data.phaseId);
        setExistingBracket(true);
        const saved = podiumFromBracket(data);
        if (JSON.stringify(saved) !== savedPodiumRef.current) {
          adoptSavedPodium(savedPodiumRef, setEditPodium, saved);
        }
        adoptSavedPopulate(savedPopulateRef, setPopulateMode, data);
      } else {
        // Gone on the server, deleted here or by another organiser: the 30 s
        // re-read (ruling 110a) is how this page learns it.
        setBracket(null);
        setBracketPhaseId(null);
        setExistingBracket(false);
        // A bracket made again takes its own stored fill choice.
        savedPopulateRef.current = null;
        // The entrants still in, under the qualify box (ruling 1373): read only while no bracket
        // exists. Silent: a failed read leaves no line and no cap, a failed re-read clears the
        // last count, and Generate's own refusal then says the server's count (Race 3). An
        // aborted read (the next re-read replaced it) keeps the count, so the line does not flicker.
        void apiRequest<{ entrantsIn: number }>(
          apiUrl,
          `/api/v1/tournaments/${selectedTournament}/bracket-entrants`,
          { signal: controller.signal },
        ).then((count) => {
          if (count.ok) setEntrantsIn(count.data.entrantsIn);
          else if (count.kind !== 'aborted') setEntrantsIn(null);
        });
      }
    });
    return () => controller.abort();
  }, [selectedTournament, apiUrl, bracketRefreshKey, t]);

  // ── Load the entrants for the override picker ──────────────────────────────
  // Refetched whenever the bracket itself refreshes (manual save, reseed,
  // realtime update) so a freshly-registered fighter appears in the picker
  // without a page reload. A team Tournament's picker lists its teams, read by `teamList` (above),
  // which also feeds the crew editor's notice; a bracket refresh reads them again.
  useEffect(() => {
    if (!selectedTournament || entrantKind === 'team') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear stale picker data when no tournament is selected
      setPickerEntrants([]);
      return;
    }
    const controller = new AbortController();
    // A failed re-read keeps the entrants of the last one; with none, the picker says it.
    void apiRequest<
      Array<{
        id: string;
        bib_number: number | null;
        seed: number | null;
        persons?: { given_name?: string | null; family_name?: string | null } | null;
      }>
    >(apiUrl, `/api/v1/tournaments/${selectedTournament}/registrations`, {
      signal: controller.signal,
    }).then((r) => {
      setEntrantsError(
        r.ok ? null : failureMessage(r, t, t('organizer.bracketPage.entrantsLoadFailed')),
      );
      if (!r.ok) return;
      const raw = r.data;
      const mapped: PickerEntrant[] = raw.map((row) => {
        // Blank when nobody typed a name: the row words it (`nameOrUnknown`), never the id.
        const displayName = `${row.persons?.given_name ?? ''} ${
          row.persons?.family_name ?? ''
        }`.trim();
        return {
          id: row.id,
          displayName,
          bibNumber: row.bib_number,
          colour: null,
        };
      });
      mapped.sort((a, b) => a.displayName.localeCompare(b.displayName));
      setPickerEntrants(mapped);
    });
    return () => controller.abort();
  }, [selectedTournament, entrantKind, apiUrl, bracketRefreshKey, t]);

  const reloadTeams = teamList.reload;
  useEffect(() => {
    if (bracketRefreshKey > 0) void reloadTeams();
  }, [bracketRefreshKey, reloadTeams]);
  const teamEntrants = teamList.teams
    .map((team) => ({
      id: team.id,
      displayName: team.name,
      bibNumber: null,
      colour: team.color,
    }))
    .sort((x, y) => x.displayName.localeCompare(y.displayName));
  const entrants = entrantKind === 'team' ? teamEntrants : pickerEntrants;
  const entrantsUnread =
    entrants.length > 0
      ? null
      : entrantKind !== 'team'
        ? entrantsError
        : teamList.loadFailure &&
          failureMessage(teamList.loadFailure, t, t('organizer.bracketPage.entrantsLoadFailed'));
  /** No bracket exists, as the server said it; with no Tournament of this phase, there is none. */
  const noBracket = selectedTournament ? bracketRead && !existingBracket : listRead;
  const filteredEntrants = useMemo(() => {
    const q = pickerFilter.trim();
    if (!q) return entrants;
    // fuzzyMatch = diacritic-insensitive, same behavior as standings/clubs
    // search ("gaelle" finds "Gaëlle").
    return entrants.filter((r) => fuzzyMatch(q, r.displayName));
  }, [entrants, pickerFilter]);

  // Event lices — for the per-fight lice pill + the edit-modal dropdown.
  useEffect(() => {
    const controller = new AbortController();
    // Silent: no lice list means the pill and the dropdown are empty, which is
    // also what an event with no lices renders.
    void apiRequest<EventLice[]>(apiUrl, `/api/v1/events/${eventId}/lices`, {
      signal: controller.signal,
    }).then((r) => {
      if (r.ok) setLices(r.data);
    });
    return () => controller.abort();
  }, [eventId, apiUrl]);

  // Referee assignment board — supplies each match's role slots + candidates
  // for the edit modal. Refetched on bracketRefreshKey so a save (which calls
  // refreshBracket) re-reads the assignments.
  useEffect(() => {
    const controller = new AbortController();
    // Silent: an unread board means the edit modal shows no role slots, and
    // the save it feeds reports its own refusal.
    void apiRequest<RefBoard>(apiUrl, `/api/v1/events/${eventId}/referee-assignment-board`, {
      signal: controller.signal,
    }).then((r) => {
      if (r.ok) setRefereeBoard(r.data);
    });
    return () => controller.abort();
  }, [eventId, apiUrl, bracketRefreshKey]);

  // Event referee skills → id-to-name map, so role slots show the operator's
  // skill name instead of the raw skill id. Mirrors RefereesTab.
  useEffect(() => {
    const controller = new AbortController();
    // Silent: without the skill names a role slot falls back to the built-in
    // label, then to the raw key — a resolution chain that already handles it.
    void apiRequest<RefereeSkill[]>(apiUrl, `/api/v1/events/${eventId}/referee-skills`, {
      signal: controller.signal,
    }).then((r) => {
      if (r.ok) setRefereeSkills(r.data);
    });
    return () => controller.abort();
  }, [eventId, apiUrl]);

  const liceNameById = useMemo(() => new Map(lices.map((l) => [l.id, l.name])), [lices]);

  const skillNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of refereeSkills) if (s.name) map.set(s.id, s.name);
    return map;
  }, [refereeSkills]);

  // Role slots for the match being edited (from the board), for the modal.
  // Plain derived value — cheap, and the React Compiler handles memoization.
  const editMatchId = overrideModal?.matchId ?? null;
  const editMatchRoleSlots: RefBoardRoleSlot[] =
    editMatchId && refereeBoard
      ? (refereeBoard.pools.find((p) => p.matchIds?.includes(editMatchId))?.roleSlots ?? [])
      : [];

  // The slot open in the edit modal + whether it can be forfeited (both sides
  // resolved, not yet completed) — gates the modal's Forfeit section, with `cutShort`.
  const editSlot = overrideModal
    ? (bracket?.slots.find((s) => s.id === overrideModal.slotId) ?? null)
    : null;
  const canForfeit =
    !!overrideModal?.matchId &&
    !!editSlot?.redSideId &&
    !!editSlot?.blueSideId &&
    editSlot?.status !== 'completed';

  // ── Realtime: update individual match cards in place ───────────────────────

  useRealtimeWithFallback({
    channelName: bracketPhaseId ? `bracket-${bracketPhaseId}` : 'bracket-idle',
    table: 'matches',
    filter: bracketPhaseId
      ? `phase_id=eq.${bracketPhaseId}`
      : 'phase_id=eq.00000000-0000-0000-0000-000000000000',
    event: '*',
    onEvent: (payload) => {
      const incoming = payload.new as IncomingMatchRow | null;
      if (!incoming?.bracket_slot_id) {
        refreshBracket();
        return;
      }
      setBracket((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          slots: prev.slots.map((s) =>
            s.matchId === incoming.id || s.id === incoming.bracket_slot_id
              ? slotFromMatchRow(s, incoming)
              : s,
          ),
        };
      });
    },
    onFallbackPoll: refreshBracket,
    fallbackPollMs: 30_000,
  });

  // ── Generate bracket ────────────────────────────────────────────────────────

  /** A generation refused, or failed: what the screen says or asks. */
  function sayGenerateRefusal(r: ApiFailure) {
    // A bracket the format does not run (S3) is no "it exists": said with its Format tab.
    const missing = phaseNotInFormat(r, phaseType);
    if (missing) return setNotInFormat(missing);
    const atStake = foughtBoutsAtStake(r);
    // NOT a message: a bracket stands, by its code, which only an unforced call gets, and the screen
    // offers to overwrite it. The same question when the bouts her yes named were reset meanwhile
    // (a count of 0). Any other refusal is said: asked again, it would be refused again, for ever.
    if (failureCode(r) === 'bracket_exists' || atStake === 0) return setShowForceConfirm(true);
    // Fought bouts would go: the server's count is asked, not this page's (ruling 285).
    if (atStake !== null) setFoughtAsk({ door: 'regenerate', count: atStake });
    else setError(discardFailureMessage(r, t, t('admin.common.generationFailed')));
  }

  // `discard`: the count the confirm on the SERVER's count named (rulings 285, 288).
  async function generate(force = false, discard = 0) {
    if (!selectedTournament) return;
    setGenerating(true);
    setError(null);
    setShowForceConfirm(false);
    setFoughtAsk(null);
    setNotInFormat(null);

    try {
      const body: Record<string, unknown> = { phaseType, seedingStrategy };
      if (qualifyCount !== '') body['qualifyCount'] = qualifyCount;
      if (bracketSize !== '') body['bracketSize'] = bracketSize;
      // Only the fields that apply in the chosen mode: the API REJECTS a
      // grand-final reset in bronze mode and a bronze match in gold mode
      // rather than ignoring them, so sending both would 400.
      if (phaseType === 'double_elim') Object.assign(body, podiumPayload(newPodium));
      if (force && discard > 0) body['discardScoredResults'] = discard;

      const r = await apiRequest<BracketResult>(
        apiUrl,
        `/api/v1/tournaments/${selectedTournament}/generate-bracket${force ? '?force=true' : ''}`,
        { method: 'POST', body },
      );

      if (!r.ok) {
        // The bracket is read again after any refusal or fault: another organiser made or changed it
        // meanwhile, or this write landed and its answer was lost. She then sees it under the words.
        refreshBracket();
        return sayGenerateRefusal(r);
      }
      const result = r.data;
      setBracket(result);
      const over = (result as { overBlock?: OverBlock }).overBlock ?? null;
      setOverBlock({ tournamentId: selectedTournament, over });
      setBracketPhaseId(result.phaseId);
      setExistingBracket(true);
      adoptSavedPodium(savedPodiumRef, setEditPodium, podiumFromBracket(result));
      adoptSavedPopulate(savedPopulateRef, setPopulateMode, result);
      // Aborts a re-read already on its way: its answer predates this write.
      refreshBracket();
    } finally {
      setGenerating(false);
    }
  }

  async function populateBracket() {
    if (!selectedTournament || populating) return;
    setPopulating(true);
    setError(null);
    setPopulateMessage(null);
    try {
      // `source` names the ORDERING the BE actually applied, not just the
      // table the fighters came from — a shuffled draw must not be reported
      // as "from pool standings".
      const r = await apiRequest<{
        source?: 'pool-standings' | 'swiss-standings' | 'registration-seed' | 'rating' | 'random';
      }>(apiUrl, `/api/v1/tournaments/${selectedTournament}/populate-bracket`, {
        method: 'POST',
        body: { seedingMode: populateMode },
      });
      if (!r.ok) {
        const ties = levelTiesOf(r);
        if (ties) return setLevelAsk({ ties, again: () => void populateBracket() });
        // A strategy the Tournament's kind refuses (a team has no rating yet), the Pools gate's
        // two 409s (a Pool still running, no Pool result yet: the operator needs to know which one
        // fired), and the 400 codes of a seeding that cannot run yet (by Swiss rank with no Swiss
        // phase or before it is over, by Pool rank with no Pool phase) are said in the reader's
        // language, before the API's English sentence.
        setError(
          kindRefusal(r, t) ??
            fillGateRefusal(r, t) ??
            failureMessage(r, t, t('admin.common.populateFailed')),
        );
        return;
      }
      const result = r.data;
      // A team's seed order is reported as `registration-seed` too: the kind words it.
      const successKey =
        result.source === 'registration-seed'
          ? words.successFromSeed
          : result.source === 'rating'
            ? 'organizer.bracket.autoPopulateSuccessFromRating'
            : result.source === 'random'
              ? 'organizer.bracket.autoPopulateSuccessFromRandom'
              : result.source === 'swiss-standings'
                ? 'organizer.bracket.autoPopulateSuccessFromSwiss'
                : 'organizer.bracket.autoPopulateSuccess';
      setPopulateMessage(t(successKey));
      refreshBracket();
    } finally {
      setPopulating(false);
    }
  }

  async function deleteBracket(discard = 0) {
    if (!bracketPhaseId || deleting) return;
    setDeleting(true);
    setError(null);
    setFoughtAsk(null);
    try {
      const said = discard > 0 ? `?discardScoredResults=${discard}` : '';
      const r = await apiRequest(apiUrl, `/api/v1/phases/${bracketPhaseId}${said}`, {
        method: 'DELETE',
      });
      if (!r.ok) {
        const atStake = foughtBoutsAtStake(r);
        if (atStake !== null) {
          setShowDeleteConfirm(false);
          setFoughtAsk({ door: 'delete', count: atStake });
          return;
        }
        setError(discardFailureMessage(r, t, t('admin.common.deleteFailed')));
        return;
      }
      // Drop client state and fall back to the empty state.
      setBracket(null);
      setBracketPhaseId(null);
      setExistingBracket(false);
      setShowDeleteConfirm(false);
      // Aborts a re-read already on its way: it would bring the bracket back.
      refreshBracket();
    } finally {
      setDeleting(false);
    }
  }

  // Phase visibility is no longer an operator toggle — tournament status
  // is the canonical public gate. The "Notify participants" link is
  // surfaced once a bracket exists; operators don't publish a phase
  // separately to send a notification.
  const notifyHref = useMemo(() => {
    if (!bracketPhaseId || !selectedTournament) return null;
    const query = new URLSearchParams({
      targetType: 'fighters_and_referees',
      severity: 'info',
      tournamentId: selectedTournament,
      title: t('organizer.phaseVisibility.bracketReadyTitle'),
      body: t('organizer.phaseVisibility.bracketReadyBody'),
    });
    return `/org/${slug}/events/${eventId}/notifications?${query.toString()}`;
  }, [bracketPhaseId, selectedTournament, t, slug, eventId]);

  // Open the edit modal for a slot, seeding the lice from the slot's current
  // match placement so the dropdown shows where it's assigned.
  function openOverride(slotId: string) {
    const slot = bracket?.slots.find((s) => s.id === slotId);
    setOverrideModal({
      slotId,
      matchId: slot?.matchId ?? null,
      sideAId: undefined,
      sideBId: undefined,
      liceId: slot?.liceId ?? null,
      roleChanges: {},
    });
    setOverrideError(null);
    setOverrideRefusal(null);
    resetForfeitDraft();
  }

  /** `confirmed`: roles the organiser confirmed over their amber reasons, one at a time. */
  async function submitOverride(confirmed: readonly string[] = []) {
    if (!overrideModal) return;
    setOverriding(true);
    setOverrideError(null);
    setOverrideRefusal(null);
    try {
      // 1. Fighters or teams (bracket slot) — only when the operator touched a side.
      if (overrideModal.sideAId !== undefined || overrideModal.sideBId !== undefined) {
        const r = await apiRequest(apiUrl, `/api/v1/bracket-slots/${overrideModal.slotId}`, {
          method: 'PATCH',
          body: slotOverrideBody(entrantKind, overrideModal.sideAId, overrideModal.sideBId),
        });
        if (!r.ok) {
          setOverrideError(
            kindRefusal(r, t) ?? failureMessage(r, t, t('admin.common.overrideFailed')),
          );
          return;
        }
      }

      const matchId = overrideModal.matchId;
      if (matchId) {
        // 2. Lice — PATCH /matches/:id (preserves scheduled_at) when changed.
        const slot = bracket?.slots.find((s) => s.id === overrideModal.slotId);
        const currentLiceId = slot?.liceId ?? null;
        if (overrideModal.liceId !== currentLiceId) {
          const r = await apiRequest(apiUrl, `/api/v1/matches/${matchId}`, {
            method: 'PATCH',
            body: { liceId: overrideModal.liceId },
          });
          if (!r.ok) {
            setOverrideError(failureMessage(r, t, t('admin.common.liceUpdateFailed')));
            return;
          }
        }

        // 3. Referees — diff the board's current assignments vs the draft and
        //    PUT only the changed (role, refereeId) pairs.
        const roleSlots =
          refereeBoard?.pools.find((p) => p.matchIds?.includes(matchId))?.roleSlots ?? [];
        const current = roleSlots.map((rs) => ({
          role: rs.role,
          refereeId: rs.assignment?.personId ?? null,
        }));
        const draft = current.map((c) => ({
          role: c.role,
          refereeId: Object.prototype.hasOwnProperty.call(overrideModal.roleChanges, c.role)
            ? (overrideModal.roleChanges[c.role] ?? null)
            : c.refereeId,
        }));
        const saved = await saveRoleChanges(
          matchId,
          diffRoleAssignments(current, draft),
          confirmed,
        );
        if (!saved.ok) {
          if ('refusal' in saved) {
            setOverrideRefusal({
              role: saved.role,
              refusal: saved.refusal,
              confirmed: [...confirmed],
            });
          } else {
            setOverrideError(
              assignFailureText(t, saved.failure, t('admin.common.refereeUpdateFailed')),
            );
          }
          return;
        }
      }

      setOverrideModal(null);
      setPickerFilter('');
      refreshBracket();
    } finally {
      setOverriding(false);
    }
  }

  async function saveBracketConfig() {
    if (!bracketPhaseId || configSaving) return;
    setConfigSaving(true);
    setConfigError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/phases/${bracketPhaseId}/bracket-config`, {
        method: 'PATCH',
        // Only `grandFinalReset` is editable in place — the podium model and
        // the cutoff reshape the losers bracket, so the API refuses them here
        // and the form locks them.
        body: { grandFinalReset: editPodium.grandFinalReset },
      });
      if (!r.ok) {
        // The 409 keeps the screen's own sentence: it names the state the
        // bracket is IN — locked because a bout has been scored — which is
        // what the form's disabled fields are already saying.
        setConfigError(
          r.kind === 'http' && r.status === 409
            ? t('organizer.phaseVisibility.configLocked')
            : failureMessage(r, t, t('admin.common.couldNotSaveConfig')),
        );
        return;
      }
      refreshBracket();
    } finally {
      setConfigSaving(false);
    }
  }

  async function submitReseed() {
    if (!bracketPhaseId || reseedRunning) return;
    setReseedRunning(true);
    setReseedError(null);
    setReseedMessage(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/phases/${bracketPhaseId}/reseed`, {
        method: 'POST',
        body: { strategy: reseedStrategy },
      });
      if (!r.ok) {
        const ties = levelTiesOf(r);
        if (ties) return setLevelAsk({ ties, again: () => void submitReseed() });
        // A 409 names the state: a Round 1 bout has started, so a reseed would rewrite a played
        // draw. A strategy the Tournament's kind refuses, and the fill's Pools gate (the reseed is
        // a fill, ruling 1391), are 409s too, and not a started Round 1. The fill's 400 codes of a
        // seeding that cannot run yet (Swiss phase missing or not over, no Pool phase) are said too.
        setReseedError(
          kindRefusal(r, t) ??
            fillGateRefusal(r, t) ??
            (r.kind === 'http' && r.status === 409
              ? t('organizer.phaseVisibility.reseedBlocked')
              : failureMessage(r, t, t('admin.common.reseedFailed'))),
        );
        return;
      }
      setReseedMessage(t('organizer.phaseVisibility.reseedSuccess'));
      setReseedOpen(false);
      refreshBracket();
    } finally {
      setReseedRunning(false);
    }
  }

  const bracketConfig: BracketConfig | undefined = bracket
    ? {
        phaseType: (bracket.phaseType as 'single_elim' | 'double_elim') ?? 'single_elim',
        rounds: bracket.rounds,
        wbRounds: bracket.wbRounds ?? undefined,
        lbRounds: bracket.lbRounds ?? undefined,
      }
    : undefined;

  // Identify the bronze slot and derive the medal podium from the bracket.
  const { bronzeMatch, podium } = useMemo(() => {
    if (!bracket) {
      return {
        bronzeMatch: null as BracketSlotData | null,
        podium: undefined as PodiumData | undefined,
      };
    }
    if (bracket.phaseType === 'double_elim') {
      return {
        bronzeMatch: null as BracketSlotData | null,
        podium: deriveDoubleElimPodium(bracket, { winnerName, loserName }),
      };
    }
    const bronze = bracket.bronzeSlotId
      ? (bracket.slots.find((s) => s.id === bracket.bronzeSlotId) ?? null)
      : null;
    if (!bronze) {
      return { bronzeMatch: null, podium: undefined };
    }
    const mainSlots = bracket.slots.filter((s) => s.id !== bronze.id);
    const maxRound = mainSlots.reduce((m, s) => Math.max(m, s.round), 0);
    const final = mainSlots.find((s) => s.round === maxRound) ?? null;
    const goldFighter = final && final.status === 'completed' ? winnerName(final) : null;
    const silverFighter = final && final.status === 'completed' ? loserName(final) : null;
    const bronzeFighter = bronze.status === 'completed' ? winnerName(bronze) : null;
    const fourthFighter = bronze.status === 'completed' ? loserName(bronze) : null;
    return {
      bronzeMatch: bronze,
      podium: {
        gold: goldFighter,
        silver: silverFighter,
        bronze: bronzeFighter,
        fourth: fourthFighter,
      },
    };
  }, [bracket]);

  // Disable Re-seed if any R1 match has started (best-effort client-side hint).
  const r1HasStartedMatch = useMemo(() => {
    if (!bracket) return false;
    return bracket.slots.some((s) => s.round === 1 && s.status !== 'scheduled' && s.status !== '');
  }, [bracket]);

  return (
    <main className="mx-auto max-w-[110rem] px-4 py-6">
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
              fallback={t('organizer.bracketPage.breadcrumbEvent')}
            />
            <span>/</span>
            <span className="text-foreground font-medium">
              {t('organizer.bracketPage.breadcrumbBracket')}
            </span>
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-3xl">
            {t('organizer.bracketPage.title')}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/org/${slug}/events/${eventId}/ai-assistant?type=bracket_plan${selectedTournament ? `&tournamentId=${selectedTournament}` : ''}`}
            className="border border-border hover:border-border text-foreground-secondary font-medium py-2 px-4 rounded-lg text-sm transition-colors"
          >
            {t('organizer.aiAssistant.suggest')}
          </Link>
          <Link
            href={withTournament(`/org/${slug}/events/${eventId}/pools`, selectedTournament)}
            className="border border-border hover:border-border text-foreground-secondary font-medium py-2 px-4 rounded-lg text-sm transition-colors"
          >
            {t('organizer.bracketPage.backToPools')}
          </Link>
        </div>
      </div>

      {/* R5: tab nav */}
      <nav
        aria-label={t('organizer.bracketPage.sectionsAria')}
        className="mb-6 flex gap-1 border-b border-border"
      >
        {BRACKET_TABS.map((tab) => {
          const disabled = tab.key === 'referees' && !selectedTournament;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => !disabled && selectTab(tab.key)}
              disabled={disabled}
              title={disabled ? t('organizer.bracketPage.tabs.disabledHint') : undefined}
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

      {listError && !listRead && (
        <ReadFailed message={listError} onRetry={() => setListAttempt((n) => n + 1)} />
      )}

      {/* R5: Referees tab — bracket + finals assignment + timeline. */}
      {activeTab === 'referees' && selectedTournament && (
        <BracketRefereesTab
          eventId={eventId}
          tournamentId={selectedTournament}
          isReadOnly={isReadOnly}
        />
      )}

      {/* Bracket tab — the existing flat content lives below the
          display-toggle wrapper. Wrapping with style=display:none keeps
          state + effects alive when switching tabs (so the Referees tab
          doesn't refetch on every toggle), at the cost of rendering both
          DOM trees in memory. The bracket tree is sizable but well-
          tolerated by the browser; the alternative (conditional render
          + state reset on every switch) was worse UX. */}
      <div style={{ display: activeTab === 'bracket' ? 'block' : 'none' }}>
        {bracketPhaseId && (
          <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface p-4">
            {notifyHref && (
              <Link href={notifyHref} className="text-sm font-semibold text-accent underline">
                {t('organizer.phaseVisibility.notifyParticipants')}
              </Link>
            )}
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => setReseedOpen(true)}
                disabled={r1HasStartedMatch || isReadOnly}
                title={r1HasStartedMatch ? t('organizer.phaseVisibility.reseedBlocked') : undefined}
                className="rounded-lg border border-border px-3 py-2 text-sm font-semibold text-foreground-secondary disabled:opacity-40"
              >
                {t('organizer.phaseVisibility.reseedButton')}
              </button>
            </div>
            {bracket?.autoAdvance === false && (
              <span className="rounded-full bg-warning/10 px-2.5 py-1 text-xs font-semibold text-warning">
                {t('organizer.bracketPage.manualMode')}
              </span>
            )}
          </div>
        )}

        {/* Tournament selector — one tab per tournament. Active tab
            highlights with the same red border treatment as the
            Bracket/Referees tab strip above. `flex-wrap` lets many
            tournaments wrap to multiple rows; the color dot mirrors
            the schedule grid for at-a-glance recognition. */}
        {choices.usable.length > 1 && (
          <nav
            aria-label={t('organizer.bracketPage.tournamentTabsLabel')}
            className="mb-4 flex flex-wrap gap-1 border-b border-border"
          >
            {choices.usable.map((tour) => {
              const active = tour.id === selectedTournament;
              return (
                <button
                  key={tour.id}
                  type="button"
                  onClick={() => setSelectedTournament(tour.id)}
                  aria-current={active ? 'page' : undefined}
                  className={[
                    'inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
                    active
                      ? 'border-accent text-accent'
                      : 'border-transparent text-foreground-secondary hover:text-foreground',
                  ].join(' ')}
                >
                  <TournamentColorDot color={tour.color} size="sm" />
                  <span>{tour.name}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* The teams that break a team rule (Call 23), above Generate: it blocks nothing. */}
        {entrantKind === 'team' && (
          <TeamRulesNotice
            rules={tournaments.find((tour) => tour.id === selectedTournament)?.team_rules}
            list={teamList}
          />
        )}

        {overBlock?.tournamentId === selectedTournament && (
          <OverBlockNotice overBlock={overBlock.over} />
        )}

        {outside && (
          <div className="mb-4">
            <PhaseNotInFormat
              phase={phaseType}
              tournamentId={selectedTournament}
              damaged={choices.damaged(selectedTournament)}
            />
          </div>
        )}

        {selectedTournament && !bracketRead && !outside && (
          <div className="mb-6">
            {bracketError ? (
              <ReadFailed message={bracketError} onRetry={refreshBracket} />
            ) : (
              <p className="text-sm text-muted">{t('common.loading')}</p>
            )}
          </div>
        )}

        {/* Generate config */}
        {noBracket && !outside && (
          <div className="bg-background border border-border rounded-xl p-5 mb-6">
            <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground-secondary mb-4">
              {t('organizer.bracketPage.configTitle')}
            </h2>
            <div className="flex flex-wrap gap-6 items-end">
              {/* The format's bracket (S3): changed on the Format tab, not here. */}
              <div>
                <p className="mb-1 text-xs font-medium text-foreground-secondary">
                  {t('organizer.bracketPage.formatLabel')}
                </p>
                <p className="py-1.5 text-sm font-semibold text-foreground">
                  {phaseType === 'double_elim'
                    ? t('organizer.bracketPage.formatDouble')
                    : t('organizer.bracketPage.formatSingle')}
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-secondary mb-1">
                  {t('organizer.bracketPage.qualifyCountLabel')}
                </label>
                <input
                  aria-label={t('organizer.bracketPage.qualifyCountLabel')}
                  type="number"
                  value={qualifyCount}
                  onChange={(e) => {
                    const typed = e.target.value === '' ? '' : parseInt(e.target.value);
                    // Capped at the entrants still in, when known (ruling 1373, Call 11), never
                    // below 2: with fewer in, Generate says its own "Need at least 2".
                    const capped =
                      typed === '' || entrantsIn === null
                        ? typed
                        : Math.min(typed, Math.max(2, entrantsIn));
                    setQualifyCount(capped);
                  }}
                  placeholder={t('organizer.bracketPage.autoPlaceholder')}
                  min="2"
                  max={entrantsIn === null ? undefined : Math.max(2, entrantsIn)}
                  className="w-24 border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 ring-accent"
                />
                {entrantsIn !== null && (
                  <p className="mt-1 text-xs text-muted">
                    {t(words.entrantsIn, { count: entrantsIn })}
                  </p>
                )}
                <p className="mt-1 max-w-xs text-xs text-muted">
                  {phaseType === 'single_elim'
                    ? t('organizer.bracketPage.qualifyHintSingle', { max: MAX_BRACKET_SIZE })
                    : t('organizer.bracketPage.qualifyHintDouble', { max: MAX_BRACKET_SIZE })}
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-secondary mb-1">
                  {t('organizer.bracketPage.sizeOverrideLabel', { max: MAX_BRACKET_SIZE })}
                </label>
                <select
                  value={bracketSize}
                  onChange={(e) => {
                    const next = e.target.value === '' ? '' : parseInt(e.target.value);
                    setBracketSize(next);
                    // Auto bracket size ⇒ Auto qualify count, so generate()
                    // omits both and the server auto-sizes from entrants.
                    if (next === '') setQualifyCount('');
                  }}
                  className="border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 ring-accent"
                >
                  <option value="">{t('organizer.bracketPage.autoOption')}</option>
                  {BRACKET_SIZE_CHOICES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 flex items-center text-xs font-medium text-foreground-secondary">
                  {t('organizer.phaseVisibility.seedingStrategyLabel')}
                  <HelpTooltip text={rulesetHelp('seedingStrategy', t)} />
                </label>
                <select
                  value={seedingStrategy}
                  onChange={(e) => setSeedingStrategy(e.target.value as SeedingStrategy)}
                  className="border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 ring-accent"
                >
                  {strategies.map((s) => (
                    <option key={s} value={s}>
                      {t(strategyLabelKey(entrantKind, s))}
                    </option>
                  ))}
                </select>
              </div>
              {phaseType === 'double_elim' && (
                <>
                  <DoubleElimPodiumOptions value={newPodium} onChange={setNewPodium} t={t} />
                  {/* A field that isn't a power of two is trimmed by a play-in
                      round. Its losers are OUT after one loss, which surprises
                      organisers who expect double elim to mean two lives for
                      everyone, so say it before they generate. */}
                  <p className="text-xs text-muted">
                    {t('organizer.bracketPage.playInQualifierNote')}
                  </p>
                </>
              )}
              <button
                onClick={() => void generate(false)}
                disabled={generating || !selectedTournament || isReadOnly}
                title={isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
                className="bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-foreground font-semibold py-2 px-5 rounded-lg text-sm transition-colors"
              >
                {generating
                  ? t('organizer.bracketPage.generating')
                  : t('organizer.bracketPage.generateButton')}
              </button>
            </div>
          </div>
        )}

        {/* Configuration card (post-generation edit) */}
        {existingBracket && bracket && (
          <div className="mb-6 rounded-xl border border-border bg-surface p-5">
            <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground-secondary mb-4">
              {t('organizer.phaseVisibility.configCardTitle')}
            </h2>
            {/* Same ⚠ text-warning treatment as the pools-not-finished notice
                below, so the two seeding warnings read as one family — and
                immediately above Regenerate, because the remedies exist to be
                read BEFORE that button is reached. */}
            {driftBanner && (
              <div
                className="mb-4 flex flex-col gap-1"
                data-testid="seeding-drift"
                // The state and each remedy's KIND are on the DOM so a browser
                // test can assert the ordering contract without reading copy
                // that exists in two languages.
                data-drift-state={bracket.seedingDrift?.state}
              >
                <p role="status" className="text-xs font-medium text-warning">
                  ⚠ {t(driftBanner.headline.key, driftBanner.headline.values)}
                </p>
                {driftBanner.remedies.map((remedy) => (
                  <p
                    key={remedy.key}
                    className="text-xs text-muted"
                    data-testid="seeding-drift-remedy"
                    data-remedy={remedy.kind}
                  >
                    {t(remedy.key, remedy.values)}
                  </p>
                ))}
              </div>
            )}
            {/* The places a fill left empty, from the read: the automatic re-fill's count shows
                too. The page is the only place that says it, no notice (ruling 1395). */}
            {(bracket.emptySeats ?? 0) > 0 && (
              <p
                role="status"
                className="mb-4 text-xs font-medium text-warning"
                data-testid="places-empty"
              >
                ⚠ {t('organizer.bracket.placesEmpty', { count: bracket.emptySeats })}
              </p>
            )}
            <div className="flex flex-wrap items-end gap-6 text-sm">
              <div>
                <p className="text-xs text-muted">
                  {t('organizer.phaseVisibility.configBracketSize')}
                </p>
                <p className="font-mono text-foreground">{bracket.bracketSize}</p>
              </div>
              <div>
                <p className="text-xs text-muted">{t(words.configCount)}</p>
                <p className="font-mono text-foreground">{bracket.fighterCount}</p>
              </div>
              <div>
                <p className="text-xs text-muted">
                  {t('organizer.phaseVisibility.configPhaseType')}
                </p>
                <p className="text-foreground">
                  {bracket.phaseType === 'double_elim'
                    ? t('organizer.bracketPage.formatDouble')
                    : t('organizer.bracketPage.formatSingle')}
                </p>
              </div>
              {bracket.phaseType === 'double_elim' && (
                <button
                  onClick={() => void saveBracketConfig()}
                  disabled={configSaving || isReadOnly}
                  className="rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 px-3 py-2 text-sm font-semibold text-accent-foreground"
                >
                  {configSaving
                    ? t('organizer.phaseVisibility.configSaving')
                    : t('organizer.phaseVisibility.configSave')}
                </button>
              )}
              <button
                onClick={() => setShowForceConfirm(true)}
                disabled={generating || deleting || isReadOnly}
                className="ml-auto rounded-lg border border-border px-3 py-2 text-sm font-semibold text-foreground-secondary disabled:opacity-50"
              >
                {generating
                  ? t('organizer.bracketPage.generating')
                  : t('organizer.bracketPage.regenerateButton')}
              </button>
              <button
                onClick={() => setShowDeleteConfirm(true)}
                disabled={generating || deleting || isReadOnly}
                className="rounded-lg border border-danger/30 bg-surface hover:bg-danger/10 px-3 py-2 text-sm font-semibold text-danger disabled:opacity-50"
              >
                {t('organizer.bracketPage.deleteButton')}
              </button>
            </div>

            {/* Auto-populate row: pick mode (Overall rank / By Pool place),
                click to fan pool standings into R1. Server
                gates on pool completion + R1-not-started; we mirror the
                pool-completion gate client-side so the warning surfaces
                before the click. */}
            <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4 text-sm">
              {bracket.poolsCompleted === false && (
                <>
                  <p role="status" className="text-xs font-medium text-warning">
                    ⚠ {t('organizer.bracket.autoPopulatePoolsNotFinished')}
                  </p>
                  <PoolBoutsLeft
                    tournamentId={selectedTournament}
                    base={`/org/${slug}/events/${eventId}`}
                    lices={lices}
                    readAgain={bracket}
                  />
                </>
              )}
              {/* The standings could not be read: not known, never "finished" (0313). The fill
                  stays open; the API checks the Pools again when it is pressed. */}
              {bracket.poolsCompleted === null && (
                <p role="status" className="text-xs font-medium text-warning">
                  ⚠ {t('organizer.bracket.autoPopulatePoolsUnknown')}
                </p>
              )}
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted">
                    {t('organizer.bracket.autoPopulateButton')}
                  </span>
                  <select
                    value={populateMode}
                    onChange={(e) => setPopulateMode(e.target.value as 'overall' | 'by-pool-place')}
                    disabled={populating}
                    className="rounded-md border border-border px-2 py-1.5 text-sm"
                  >
                    <option value="overall">
                      {t('organizer.bracket.autoPopulateModeOverall')}
                    </option>
                    <option value="by-pool-place">
                      {t('organizer.bracket.autoPopulateModeByPoolPlace')}
                    </option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    // Straight-to-bracket tournaments (no pool phase)
                    // will fall through to the registration-seed
                    // branch server-side. Show a confirm dialog first
                    // so the operator doesn't mis-seed without knowing
                    // that's what's about to happen.
                    if (bracket.hasPoolPhase === false) {
                      setShowSeedFallbackConfirm(true);
                      return;
                    }
                    void populateBracket();
                  }}
                  disabled={
                    populating || !existingBracket || bracket.poolsCompleted === false || isReadOnly
                  }
                  title={
                    bracket.poolsCompleted === false
                      ? t('organizer.bracket.autoPopulatePoolsNotFinished')
                      : undefined
                  }
                  className="rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 px-3 py-2 text-sm font-semibold text-accent-foreground"
                >
                  {populating ? '…' : t('organizer.bracket.autoPopulateButton')}
                </button>
                {/* Statuses, as `PageAlert` draws a success: a screen reader hears the fill's
                    answer without moving there. */}
                {populateMessage && (
                  <span role="status" className="text-xs text-success">
                    {populateMessage}
                  </span>
                )}
              </div>
            </div>
            {bracket.phaseType === 'double_elim' && (
              <>
                {/* Same controls as the generate form, so the podium model an
                    existing bracket was built with stays visible. Everything
                    but the grand-final reset is locked: those options decide
                    which slots exist. */}
                <DoubleElimPodiumOptions
                  value={editPodium}
                  onChange={setEditPodium}
                  t={t}
                  structuralLocked
                />
                <p className="mt-3 text-xs text-muted">
                  {t('organizer.phaseVisibility.configGrandFinalResetHint')}
                </p>
              </>
            )}
            {configError && <p className="mt-2 text-sm text-danger">{configError}</p>}
            {reseedMessage && <p className="mt-2 text-sm text-success">{reseedMessage}</p>}
          </div>
        )}

        {notInFormat && (
          <div className="mb-4">
            <PhaseNotInFormat phase={notInFormat} tournamentId={selectedTournament} />
          </div>
        )}

        {error && (
          <div className="bg-danger/10 border border-danger/30 text-danger rounded-lg px-4 py-3 mb-4 text-sm">
            {error}
          </div>
        )}

        {/* Auto-populate "no pool phase → registration seed" confirm */}
        <Modal
          open={showSeedFallbackConfirm}
          onClose={() => setShowSeedFallbackConfirm(false)}
          size="sm"
          title={t('organizer.bracket.autoPopulateNoPoolsTitle')}
          footer={
            <>
              <button
                type="button"
                onClick={() => setShowSeedFallbackConfirm(false)}
                className="px-4 py-2 border border-border rounded-lg text-sm text-foreground-secondary hover:bg-background"
              >
                {t('organizer.bracket.autoPopulateNoPoolsCancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSeedFallbackConfirm(false);
                  void populateBracket();
                }}
                className="px-4 py-2 bg-accent hover:bg-accent-hover text-accent-foreground font-semibold rounded-lg text-sm"
              >
                {t(words.noPoolsConfirm)}
              </button>
            </>
          }
        >
          <p className="text-4xl mb-3">⚠️</p>
          <p className="text-foreground-secondary text-sm mb-5">{t(words.noPoolsBody)}</p>
        </Modal>

        <RegenerateConfirm
          open={showForceConfirm}
          playedMatchCount={playedMatchCount}
          onCancel={() => setShowForceConfirm(false)}
          onYes={() => void generate(true)}
        />
        {levelAsk && (
          <LevelSeatsDialog
            key={levelAsk.ties.map((tie) => tie.entrantIds.join()).join(' ')}
            tournamentId={selectedTournament}
            ties={levelAsk.ties}
            onClose={() => setLevelAsk(null)}
            onStored={() => {
              setLevelAsk(null);
              levelAsk.again();
            }}
          />
        )}
        <FoughtBoutsConfirm
          ask={foughtAsk}
          onCancel={() => setFoughtAsk(null)}
          doors={{ delete: deleteBracket, regenerate: (count) => generate(true, count) }}
        />

        {/* Delete confirm modal — distinct from regenerate: leaves no bracket behind. */}
        {bracket && (
          <Modal
            open={showDeleteConfirm}
            onClose={() => setShowDeleteConfirm(false)}
            busy={deleting}
            size="sm"
            title={t('organizer.bracketPage.deleteConfirmTitle')}
            footer={
              <>
                <button
                  onClick={() => setShowDeleteConfirm(false)}
                  disabled={deleting}
                  className="flex-1 px-4 py-2 border border-border rounded-lg text-sm text-foreground-secondary hover:bg-background disabled:opacity-50"
                >
                  {t('organizer.bracketPage.cancel')}
                </button>
                <button
                  onClick={() => void deleteBracket()}
                  disabled={deleting}
                  className="flex-1 px-4 py-2 bg-danger hover:bg-danger-hover text-danger-foreground font-semibold rounded-lg text-sm disabled:opacity-50"
                >
                  {deleting
                    ? t('organizer.bracketPage.deleting')
                    : t('organizer.bracketPage.deleteButton')}
                </button>
              </>
            }
          >
            <p className="text-4xl mb-3 text-center">🗑️</p>
            <p className="text-foreground-secondary text-sm mb-4 text-center">
              {t('organizer.bracketPage.deleteConfirmBody')}
            </p>
            <ul className="text-sm text-foreground-secondary mb-5 space-y-1 mx-auto max-w-[240px]">
              <li className="flex justify-between">
                <span>{t('organizer.bracketPage.deleteRowSlots')}</span>
                <span className="font-mono text-foreground">{bracket.slots?.length ?? 0}</span>
              </li>
              <li className="flex justify-between">
                <span>{t('organizer.bracketPage.deleteRowMatches')}</span>
                <span className="font-mono text-foreground">{bracket.slots?.length ?? 0}</span>
              </li>
              {/* The three rows below were missing entirely: the bare
                  `DELETE FROM phases` behind this cascades through `matches`
                  to every exchange, card and forfeit record, and each match's
                  piste and time die with its row. */}
              {playedMatchCount > 0 && (
                <li className="flex justify-between text-danger">
                  <span>{t('organizer.bracketPage.deleteRowPlayed')}</span>
                  <span className="font-mono">{playedMatchCount}</span>
                </li>
              )}
              <li className="flex justify-between text-muted">
                <span>{t('organizer.bracketPage.deleteRowResults')}</span>
                <span className="font-mono">{t('organizer.bracketPage.deleteRowCascaded')}</span>
              </li>
              <li className="flex justify-between text-muted">
                <span>{t('organizer.bracketPage.deleteRowSchedule')}</span>
                <span className="font-mono">{t('organizer.bracketPage.deleteRowCascaded')}</span>
              </li>
              <li className="flex justify-between text-muted">
                <span>{t('organizer.bracketPage.deleteRowReferees')}</span>
                <span className="font-mono">{t('organizer.bracketPage.deleteRowCascaded')}</span>
              </li>
            </ul>
            <p className="text-xs text-muted mb-5 text-center">{t(words.deleteConfirmHint)}</p>
          </Modal>
        )}

        {/* Override modal — searchable picker of the Registrations, or of
            the teams on a team Tournament. Two panes, one per side
            (A = red, B = blue). Each pane shows the same filtered list;
            clicking a row sets that side to the entrant; "Clear" sends an
            explicit null so the backend wipes the assignment. */}
        {overrideModal && (
          <Modal
            open
            onClose={() => {
              setOverrideModal(null);
              setPickerFilter('');
              resetForfeitDraft();
            }}
            busy={overriding}
            size="lg"
            title={t('organizer.bracket.overrideModal.title')}
            footer={
              <>
                <button
                  onClick={() => {
                    setOverrideModal(null);
                    setPickerFilter('');
                    resetForfeitDraft();
                  }}
                  className="flex-1 px-4 py-2 border border-border rounded-lg text-sm text-foreground-secondary hover:bg-background"
                >
                  {t('organizer.bracketPage.cancel')}
                </button>
                <button
                  onClick={() => void submitOverride()}
                  disabled={overriding || isReadOnly}
                  className="flex-1 px-4 py-2 bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-foreground font-semibold rounded-lg text-sm"
                >
                  {overriding ? t('organizer.bracketPage.saving') : t('organizer.bracketPage.save')}
                </button>
              </>
            }
          >
            <input
              aria-label={t(words.filterPlaceholder)}
              type="text"
              value={pickerFilter}
              onChange={(e) => setPickerFilter(e.target.value)}
              placeholder={t(words.filterPlaceholder)}
              className="w-full border border-border rounded-lg px-3 py-1.5 text-sm mb-3 focus:outline-none focus:ring-2 ring-accent"
            />
            {entrantsUnread && (
              <div className="mb-3">
                <ReadFailed message={entrantsUnread} onRetry={refreshBracket} />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 mb-4">
              {(['A', 'B'] as const).map((side) => {
                const currentId = side === 'A' ? overrideModal.sideAId : overrideModal.sideBId;
                const sideLabel = side === 'A' ? t(words.sideA) : t(words.sideB);
                const setSide = (value: string | null) =>
                  setOverrideModal({
                    ...overrideModal,
                    ...(side === 'A' ? { sideAId: value } : { sideBId: value }),
                  });
                return (
                  <div
                    key={side}
                    className="flex flex-col rounded-lg border border-border bg-background"
                  >
                    <div className="border-b border-border px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted">
                      {sideLabel}
                    </div>
                    <div className="max-h-48 overflow-y-auto">
                      {entrantsUnread ? null : filteredEntrants.length === 0 ? (
                        <p className="px-3 py-3 text-xs italic text-muted">{t(words.empty)}</p>
                      ) : (
                        filteredEntrants.map((reg) => {
                          const active = currentId === reg.id;
                          return (
                            <button
                              key={reg.id}
                              type="button"
                              onClick={() => setSide(reg.id)}
                              className={[
                                'flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm transition-colors border-b border-border last:border-b-0',
                                active
                                  ? 'bg-accent/10 text-accent font-semibold'
                                  : 'text-foreground-secondary hover:bg-surface',
                              ].join(' ')}
                            >
                              <span className="truncate">
                                <TeamChip colour={reg.colour} />
                                {nameOrUnknown(reg.displayName, 'fighter', t, reg.bibNumber)}
                              </span>
                              {reg.bibNumber !== null && (
                                <span className="shrink-0 rounded bg-border px-1 py-px text-[10px] text-foreground-secondary">
                                  #{reg.bibNumber}
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSide(null)}
                      className={[
                        'border-t border-border px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-surface',
                        currentId === null ? 'bg-accent/10 text-accent' : '',
                      ].join(' ')}
                    >
                      {t('organizer.bracket.overrideModal.clear')}
                    </button>
                  </div>
                );
              })}
            </div>
            {overrideModal.matchId && (
              <div className="mb-4 space-y-2 border-t border-border pt-3">
                {entrantKind === 'team' &&
                  boutTeamsUnchecked(teamList, [editSlot?.red?.teamId, editSlot?.blue?.teamId]) && (
                    <UncheckedFightersNotice compact />
                  )}
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-semibold text-foreground-secondary">
                    {t('organizer.bracket.overrideModal.liceLabel')}
                  </span>
                  <select
                    value={overrideModal.liceId ?? ''}
                    onChange={(e) =>
                      setOverrideModal({ ...overrideModal, liceId: e.target.value || null })
                    }
                    className="rounded-md border border-border px-2 py-1 text-sm"
                  >
                    <option value="">{t('organizer.bracket.overrideModal.liceNone')}</option>
                    {lices.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </label>
                {editMatchRoleSlots.map((rs) => {
                  const current = rs.assignment?.personId ?? null;
                  const value = Object.prototype.hasOwnProperty.call(
                    overrideModal.roleChanges,
                    rs.role,
                  )
                    ? (overrideModal.roleChanges[rs.role] ?? '')
                    : (current ?? '');
                  const options = [...rs.candidates.recommended, ...rs.candidates.warning];
                  const currentMissing =
                    current !== null && !options.some((c) => c.personId === current);
                  return (
                    <label
                      key={rs.role}
                      className="flex items-center justify-between gap-3 text-sm"
                    >
                      <span className="font-semibold text-foreground-secondary">
                        {slotRoleName(rs, t, skillNameById)}
                      </span>
                      <select
                        value={value}
                        onChange={(e) =>
                          setOverrideModal({
                            ...overrideModal,
                            roleChanges: {
                              ...overrideModal.roleChanges,
                              [rs.role]: e.target.value || null,
                            },
                          })
                        }
                        className="rounded-md border border-border px-2 py-1 text-sm"
                      >
                        <option value="">{t('organizer.bracket.overrideModal.refereeNone')}</option>
                        {currentMissing && rs.assignment && (
                          <option value={current ?? ''}>
                            {nameOrUnknown(rs.assignment.displayName, 'referee', t)}
                          </option>
                        )}
                        {options.map((c) =>
                          c.personId ? (
                            <option key={c.personId} value={c.personId}>
                              {nameOrUnknown(c.displayName, 'referee', t)}
                            </option>
                          ) : null,
                        )}
                      </select>
                    </label>
                  );
                })}
              </div>
            )}
            {(canForfeit || cutShort) && editSlot && (
              <div className="mb-4 rounded-lg border border-danger/30 bg-danger/10 p-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-danger">
                  {t('organizer.bracketPage.forfeitTitle')}
                </p>
                <div className="mb-2 space-y-1.5">
                  {(['red', 'blue'] as const).map((side) => {
                    const name = forfeitNameOf(editSlot, side);
                    const active = forfeitSide === side;
                    return (
                      <button
                        key={side}
                        type="button"
                        onClick={() => setForfeitSide(side)}
                        className={[
                          'w-full rounded-md border px-3 py-1.5 text-left text-sm transition-colors',
                          active
                            ? 'border-danger bg-surface text-danger'
                            : 'border-border bg-surface hover:border-border',
                        ].join(' ')}
                      >
                        <span className="font-semibold">
                          {side === 'red' ? t(words.forfeitRed) : t(words.forfeitBlue)}
                        </span>
                        <span className="ml-2 text-foreground-secondary">— {name ?? '?'}</span>
                      </button>
                    );
                  })}
                </div>
                <select
                  value={forfeitReason}
                  onChange={(e) => setForfeitReason(e.target.value as ForfeitReason)}
                  className="mb-2 w-full rounded-md border border-border px-2 py-1 text-sm"
                >
                  <option value="voluntary">
                    {t('organizer.bracketPage.forfeitReasonVoluntary')}
                  </option>
                  <option value="no_show">{t('organizer.bracketPage.forfeitReasonNoShow')}</option>
                  <option value="injury">{t('organizer.bracketPage.forfeitReasonInjury')}</option>
                  <option value="black_card_1">
                    {t('organizer.bracketPage.forfeitReasonBlackCard1')}
                  </option>
                  <option value="black_card_2">
                    {t('organizer.bracketPage.forfeitReasonBlackCard2')}
                  </option>
                  <option value="conduct_violation">
                    {t('organizer.bracketPage.forfeitReasonConduct')}
                  </option>
                </select>
                {cutShort && (
                  <p className="mb-2 text-xs text-danger">
                    {t('organizer.bracketPage.forfeitPressAgain')}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void submitForfeit()}
                  disabled={forfeitBusy || !forfeitSide || isReadOnly}
                  className="w-full rounded-md bg-danger px-3 py-1.5 text-sm font-semibold text-danger-foreground hover:bg-danger-hover disabled:opacity-50"
                >
                  {forfeitBusy ? '…' : t('organizer.bracketPage.forfeitTitle')}
                </button>
              </div>
            )}
            {/* Outside the section: the bout may be completed by now, and the section gone. */}
            {forfeitError && <p className="text-danger text-sm mb-3">{forfeitError}</p>}
            {overrideError && <p className="text-danger text-sm mb-3">{overrideError}</p>}
            {overrideRefusal && (
              <RefereeRefusalNotice
                refusal={overrideRefusal.refusal}
                busy={overriding}
                onConfirm={() =>
                  void submitOverride([...overrideRefusal.confirmed, overrideRefusal.role])
                }
                onDismiss={() => setOverrideRefusal(null)}
              />
            )}
          </Modal>
        )}

        {/* Re-seed modal */}
        <Modal
          open={reseedOpen}
          onClose={() => {
            setReseedOpen(false);
            setReseedError(null);
          }}
          busy={reseedRunning}
          size="md"
          title={t('organizer.phaseVisibility.reseedTitle')}
          description={t('organizer.phaseVisibility.reseedHint')}
          footer={
            <>
              <button
                onClick={() => {
                  setReseedOpen(false);
                  setReseedError(null);
                }}
                className="flex-1 px-4 py-2 border border-border rounded-lg text-sm text-foreground-secondary hover:bg-background"
              >
                {t('organizer.bracketPage.cancel')}
              </button>
              <button
                onClick={() => void submitReseed()}
                disabled={reseedRunning || r1HasStartedMatch}
                className="flex-1 px-4 py-2 bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-foreground font-semibold rounded-lg text-sm"
              >
                {reseedRunning
                  ? t('organizer.phaseVisibility.reseedApplying')
                  : t('organizer.phaseVisibility.reseedApply')}
              </button>
            </>
          }
        >
          <label className="mb-1 flex items-center text-xs font-medium text-foreground-secondary">
            {t('organizer.phaseVisibility.reseedStrategyLabel')}
            <HelpTooltip text={rulesetHelp('seedingStrategy', t)} />
          </label>
          <select
            value={reseedStrategy}
            onChange={(e) => setReseedStrategy(e.target.value as SeedingStrategy)}
            className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 ring-accent mb-4"
          >
            {strategies.map((s) => (
              <option key={s} value={s}>
                {t(strategyLabelKey(entrantKind, s))}
              </option>
            ))}
          </select>
          {reseedError && <p className="text-danger text-sm mb-3">{reseedError}</p>}
        </Modal>

        {/* Bracket preview */}
        {bracket && (
          <div>
            <div className="flex flex-wrap items-center gap-4 mb-4 text-sm text-muted">
              <span>{t('organizer.bracketPage.summarySlots', { count: bracket.bracketSize })}</span>
              <span>·</span>
              <span>{t('organizer.bracketPage.summaryRounds', { count: bracket.rounds })}</span>
              <span>·</span>
              <span>{t('organizer.bracketPage.summaryByes', { count: bracket.byeCount })}</span>
              {bracket.hasPlayInRound && (
                <>
                  <span>·</span>
                  <span>
                    {t('organizer.phaseVisibility.bracketSummaryPlayIns', {
                      count: bracket.playInMatchCount ?? 0,
                    })}
                  </span>
                </>
              )}
              <span>·</span>
              <span>
                {t('organizer.bracketPage.summaryMatchSlots', { count: bracket.totalSlots })}
              </span>
              {bracket.phaseType === 'double_elim' && (
                <>
                  <span>·</span>
                  <span className="text-info">{t('organizer.bracketPage.summaryDoubleElim')}</span>
                </>
              )}
              {bronzeMatch && (
                <>
                  <span>·</span>
                  <span className="text-gold-text">
                    {t('organizer.bracketPage.summaryBronzeMatch')}
                  </span>
                </>
              )}
            </div>
            {podium && (
              <div className="mb-4 rounded-xl border border-border bg-surface p-4">
                <MedalPodium
                  podium={podium}
                  showBronze={!!bronzeMatch}
                  labels={{
                    title: t('organizer.phaseVisibility.podiumTitle'),
                    gold: t('organizer.phaseVisibility.podiumGold'),
                    silver: t('organizer.phaseVisibility.podiumSilver'),
                    bronze: t('organizer.phaseVisibility.podiumBronze'),
                    fourth: t('organizer.phaseVisibility.podiumFourth'),
                    tbd: t('organizer.phaseVisibility.podiumTbd'),
                  }}
                />
              </div>
            )}
            <div className="rounded-xl border border-border bg-surface p-4">
              <BracketView
                slots={bracket.slots
                  .filter((s) => s.id !== bronzeMatch?.id)
                  .map((s) => ({
                    ...s,
                    liceName: s.liceId ? (liceNameById.get(s.liceId) ?? null) : null,
                  }))}
                rounds={bracket.rounds}
                bracketConfig={bracketConfig}
                redColor={redColor}
                blueColor={blueColor}
                bronzeMatch={
                  bronzeMatch
                    ? {
                        ...bronzeMatch,
                        liceName: bronzeMatch.liceId
                          ? (liceNameById.get(bronzeMatch.liceId) ?? null)
                          : null,
                      }
                    : bronzeMatch
                }
                weapon={tournamentWeapon}
                bracketSize={bracket.bracketSize}
                // The board is drawn once its first read has landed, never before.
                armed
                onMatchClick={(matchId, slotId) => {
                  // Empty slot → override modal so the operator can
                  // place fighters. Match exists → jump straight into
                  // the match-direct scoring pad. The match-direct route
                  // works without a lice context, so no liceId branching
                  // is needed — the operator always lands on the
                  // specific match they clicked. The audit / forfeit
                  // page is no longer the fallback — operators reach it
                  // via the WO chip on each card.
                  if (!matchId) {
                    openOverride(slotId);
                    return;
                  }
                  // Same-origin proxy at `/scoring/*` serves the scoring
                  // PWA; externalDisplay carries the read-only admin
                  // scoreboard URL so the operator can open the
                  // projection screen in a new tab.
                  const scoreboardHref = `/display/${matchId}`;
                  const href = buildMatchScoringHref(
                    STAFF_APP_PREFIX,
                    matchId,
                    window.location.href,
                    scoreboardHref,
                  );
                  if (href) window.location.href = href;
                }}
                onOverrideSlot={(slotId) => openOverride(slotId)}
                playInLabel={t('organizer.phaseVisibility.playIns')}
                t={t}
              />
            </div>
          </div>
        )}

        {noBracket && !bracket && !generating && !outside && (
          <div className="text-center py-14 px-8 bg-surface border border-border rounded-xl shadow-sm">
            <div className="mx-auto mb-4 w-12 h-12 rounded-full bg-gold/10 flex items-center justify-center text-2xl">
              🏆
            </div>
            <h3 className="font-display font-semibold text-lg sm:text-xl text-foreground mb-1">
              {t('organizer.bracketPage.emptyTitle')}
            </h3>
            <p className="text-muted text-sm mb-5 max-w-md mx-auto">{t(words.emptyBody)}</p>
            <button
              onClick={() => void generate(false)}
              disabled={generating || !selectedTournament || isReadOnly}
              title={isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
              className="inline-flex items-center gap-2 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 px-4 py-2 text-sm font-semibold text-accent-foreground"
            >
              {t('organizer.bracketPage.generateButton')}
            </button>
          </div>
        )}
      </div>
      {/* R5: end of bracket-tab content wrapper */}
    </main>
  );
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Which side won, for the podium. Score comparison put the WRONG NAME on the
 * gold step whenever a final was decided by a forfeit, a walkover or a
 * `referee_decision` override — the exact cases explicit scores exist for.
 * web-public's `tournament-data.ts` has always read the recorded winner; this
 * copy is the one that drifted.
 */
function podiumSide(slot: BracketSlotData): 'red' | 'blue' | null {
  return resolveMatchWinner({
    status: 'completed', // both callers gate on slot.status === 'completed'
    winnerSideId: slot.winnerSideId,
    redSideId: slot.redSideId,
    blueSideId: slot.blueSideId,
  });
}

type PodiumFighter = NonNullable<PodiumData['gold']>;

/** A podium place: the side's name and club, and a team's colour for its chip. */
function sideName(slot: BracketSlotData, side: 'red' | 'blue' | null): PodiumFighter | null {
  if (side === 'red' && slot.redFighterName) {
    return {
      fighterName: slot.redFighterName,
      clubAbbrev: slot.redClubAbbrev,
      colour: slot.red?.colour ?? null,
    };
  }
  if (side === 'blue' && slot.blueFighterName) {
    return {
      fighterName: slot.blueFighterName,
      clubAbbrev: slot.blueClubAbbrev,
      colour: slot.blue?.colour ?? null,
    };
  }
  return null;
}

function winnerName(slot: BracketSlotData): PodiumFighter | null {
  return sideName(slot, podiumSide(slot));
}

function loserName(slot: BracketSlotData): PodiumFighter | null {
  const winner = podiumSide(slot);
  return sideName(slot, winner === null ? null : winner === 'red' ? 'blue' : 'red');
}

/** The configuration form takes a podium the server holds, and remembers it as the saved one. */
function adoptSavedPodium(
  savedRef: RefObject<string | null>,
  setForm: (value: PodiumOptionsValue) => void,
  saved: PodiumOptionsValue,
): void {
  savedRef.current = JSON.stringify(saved);
  setForm(saved);
}

/**
 * The fill form takes the stored fill mode, but only when the SAVED mode changed since it last
 * took one (Race 2): a re-read with the same mode keeps a choice not pressed yet; a new mode
 * (another organiser's fill) shows. No mode stored, or one the page does not know (stored before
 * ruling 1393 renamed it, on a stack not wiped): "Overall rank", the server's own default, which
 * the strict request accepts.
 */
function adoptSavedPopulate(
  savedRef: RefObject<string | null>,
  setMode: (mode: 'overall' | 'by-pool-place') => void,
  bracket: Pick<BracketResult, 'populateSeedingMode'>,
): void {
  const mode = bracket.populateSeedingMode;
  const saved = JSON.stringify(mode);
  if (saved === savedRef.current) return;
  savedRef.current = saved;
  setMode(mode === 'by-pool-place' ? 'by-pool-place' : 'overall');
}
