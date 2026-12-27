/**
 * One read of a bout from the server, and what it means for the bout screen.
 *
 * Combines `GET /matches/:id` (the raw row: registrations, scores, lock, round
 * state) and `GET /matches/:id/summary` (labels: round code, the two names,
 * the Tournament).
 *
 * GONE vs FAILED vs UNREACHABLE. A bad status used to mean one thing, "the
 * bout is deleted", and that is wrong the moment the tablet loses wifi: the
 * service worker RESOLVES a synthetic 503 for every /api/ call.
 * `classifySyncFailure` is the one owner of "is this no network". A request
 * that gets no answer at all (no service worker), and an answer that cannot be
 * read (a hall's sign-in page in place of the API), are the same verdict.
 * Only a 404 says the bout is gone. Any other answer (a 500, a 502 while the
 * API restarts, a 429) is the server failing, and says nothing about the bout.
 * Nor does a 404 to a tablet whose caller the server refused (ruling 1051):
 * the read is public, and it hides a draft Event's bout from a stranger as if
 * it were unknown. Read as gone, it deleted the tablet's copy and the blind
 * Order draft, which is in no queue. A tablet that sent nothing since its PIN
 * was reset was never refused, so a 404 is "gone" only once the staff session
 * is confirmed live (`staffSessionLive`).
 *
 * Pure but for the fetches and the caller's state it is given.
 */
import type { MatchFormatConfig, TournamentScoringConfig } from '@myclash/types';
import { presentationStepOf, type PresentationStep } from '@myclash/types/presentation';
import type { BoutTeamAnswer, BoutTeamMember, DeclaredOrdersAnswer } from '@myclash/types/lineups';
import { matchWeaponsOf, seatWeaponsOf } from '@myclash/types/seat-weapons';
import type { MatchInfo } from '../components/MatchView';
import { isCallerRefused } from '../offline/caller-refusal';
import { classifySyncFailure, type FailureBody } from '../offline/failure-kind';
import { staffSessionLive } from './staff-session-live';

/**
 * The rules a bout scores with, from its own copy of its rules (ruling K, 2026-10-18: the bout
 * read carries them; `withBoutRules` on the server builds them). A bout keeps the rules it
 * started under, so these, not its Tournament's of now, are what the pad scores with. Display
 * (side colours, quick penalties) is the Tournament's, read from `/match-config`.
 */
export interface PadBoutRules {
  /**
   * The copy these rules are read from: a Start names it (`queuePress`). None on rules a tablet
   * kept before the server sent it.
   */
  id?: string;
  matchFormat: MatchFormatConfig;
  afterblowMode: TournamentScoringConfig['afterblowMode'];
  buttons: TournamentScoringConfig['buttons'];
  /** The card ruleset the copy pins; null is the built-in. */
  cardRulesetId: string | null;
}

export type BoutRead =
  /** `labelled` is false when the summary did not land: the bout has no names. */
  | { kind: 'bout'; match: MatchInfo; labelled: boolean }
  /** The server says there is no such bout, to a caller whose staff session it confirmed. */
  | { kind: 'gone' }
  /** A fault of the server, or a 404 with no session confirmed. Nothing is known about the bout. */
  | { kind: 'failed' }
  /** No network: nothing is known about the bout. */
  | { kind: 'unreachable' };

/** `GET /matches/:id` is a `select('*')`: the columns the pad reads. */
export interface BoutRow {
  id: string;
  match_number_label: string | null;
  status: string;
  red_registration_id: string | null;
  blue_registration_id: string | null;
  red_team_id: string | null;
  blue_team_id: string | null;
  red_score: number | null;
  blue_score: number | null;
  winner_registration_id: string | null;
  /** The recorded winner when a team won: exactly one of the two winner columns is set. */
  winner_team_id: string | null;
  locked_at: string | null;
  lice_id: string | null;
  end_reason: string | null;
  // Best-of-N round state (matches columns; default to a single round).
  current_round: number | null;
  red_round_wins: number | null;
  blue_round_wins: number | null;
  rounds_json: unknown;
  awaiting_round_advance: boolean | null;
  /** The step of its presentation on the big screen (ruling 1828). Absent from an older server. */
  presentation_step?: number | null;
  /** Not a column: the edition the server decides the bout with (`withBoutRules`). */
  decision_edition?: string;
  /** Not a column: the bout's own rules. Left out when the server could not build them. */
  rules?: PadBoutRules;
}

/**
 * A team side of the bout with its members (2a call 17). Null: the side is no team. 'unknown': the
 * members could not be read, so the pad keeps the ones it holds (`withHeldMembers`).
 */
export type SummaryTeam = BoutTeamAnswer;

export interface BoutSummary {
  roundCode: string;
  redName: string;
  blueName: string;
  redClub?: string | null;
  blueClub?: string | null;
  /** A team side's colour chip (a colour token); null for a Fighter's side (call 6). */
  redColour?: string | null;
  blueColour?: string | null;
  weapon: string;
  tournamentId: string;
  tournamentName?: string | null;
  poolName?: string | null;
  roundToken?: string | null;
  liceName?: string | null;
  phaseType: 'pool' | 'single_elim' | 'double_elim' | 'swiss' | null;
  /** Effective best-of for this match's phase (not a matches column). */
  bestOf?: number;
  /** The bout's Event is completed or archived: its results are frozen. Absent from an older server. */
  eventOver?: boolean;
  /** The table referee can present it on the big screen (ruling 1823). Absent from an older server. */
  presentable?: boolean;
  /** Both teams' members. Absent from a server before slice 2a. */
  redTeam?: SummaryTeam;
  blueTeam?: SummaryTeam;
  /** The Tournament's "Blind line-up" switch, and the bout's declared pair. Absent before slice 5. */
  blindLineUp?: boolean;
  orders?: DeclaredOrdersAnswer;
  /** The Tournament's weapon per number, only when it holds a label (slice 7c, Call 66). */
  seatWeapons?: (string | null)[];
  /** The bout's own weapons (the Armoury); 'unknown' when the server could not read them. */
  matchWeapons?: unknown;
}

export async function readBout(
  apiUrl: string,
  matchId: string,
  fetchFn: typeof fetch = fetch,
  callerRefused: () => boolean = isCallerRefused,
): Promise<BoutRead> {
  try {
    const [rawRes, summaryRes] = await Promise.all([
      fetchFn(`${apiUrl}/api/v1/matches/${matchId}`, { credentials: 'include' }),
      fetchFn(`${apiUrl}/api/v1/matches/${matchId}/summary`, { credentials: 'include' }),
    ]);
    if (!rawRes.ok) {
      const body = (await rawRes.json().catch(() => null)) as FailureBody | null;
      if (classifySyncFailure(rawRes.status, body) === 'offline') return { kind: 'unreachable' };
      if (rawRes.status !== 404) return { kind: 'failed' };
      // Asked when the answer lands: a refusal can meet a hit while the bout is read. Then the
      // session is confirmed: a tablet that sent nothing since its PIN was reset was never refused.
      if (callerRefused()) return { kind: 'failed' };
      return { kind: (await staffSessionLive(apiUrl, fetchFn)) ? 'gone' : 'failed' };
    }
    const raw = (await rawRes.json()) as BoutRow;
    // Soft requirement: the summary is labels only. It can fail alone (a fault
    // of one of its reads, a bout deleted between the two requests). The
    // scoreboard opens with blank labels rather than blocking the whole page on
    // a name lookup. A bracket slot with no fighters yet HAS a summary, with
    // blank names.
    const summary = summaryRes.ok ? ((await summaryRes.json()) as BoutSummary) : null;
    return { kind: 'bout', match: boutOf(raw, summary), labelled: summary !== null };
  } catch {
    return { kind: 'unreachable' };
  }
}

/**
 * The bout as the screen holds it. The ONE builder: the read of a whole piste
 * (`piste-read.ts`) gives the same row and the same summary per bout, so a copy
 * read ahead and a copy read by the bout screen have one shape.
 *
 * A summary that did not land is a failed read: a team side's members are then 'unknown', never
 * "no team" (null), so the held ones are kept (`withHeldMembers`).
 */
export function boutOf(raw: BoutRow, summary: BoutSummary | null): MatchInfo {
  return {
    id: raw.id,
    matchNumberLabel: raw.match_number_label ?? '',
    roundCode: summary?.roundCode ?? '',
    status: raw.status,
    redRegistrationId: raw.red_registration_id,
    blueRegistrationId: raw.blue_registration_id,
    redTeamId: raw.red_team_id,
    blueTeamId: raw.blue_team_id,
    ...teamPartOf(raw, summary),
    redScore: raw.red_score ?? 0,
    blueScore: raw.blue_score ?? 0,
    // GET /matches/:id is a select('*'), so this has always been on the wire:
    // the client simply dropped it, and the end-of-match overlay announced
    // whoever had more points.
    winnerRegistrationId: raw.winner_registration_id ?? null,
    winnerTeamId: raw.winner_team_id ?? null,
    redFighterName: summary?.redName ?? '',
    blueFighterName: summary?.blueName ?? '',
    redClub: summary?.redClub ?? null,
    blueClub: summary?.blueClub ?? null,
    redColour: summary?.redColour ?? null,
    blueColour: summary?.blueColour ?? null,
    weapon: summary?.weapon ?? '',
    tournamentId: summary?.tournamentId,
    tournamentName: summary?.tournamentName ?? null,
    poolName: summary?.poolName ?? null,
    roundToken: summary?.roundToken ?? null,
    liceName: summary?.liceName ?? null,
    phaseType: summary?.phaseType ?? null,
    lockedAt: raw.locked_at,
    liceId: raw.lice_id,
    endReason: raw.end_reason ?? null,
    // bestOf is the effective number from the summary; the live round counters
    // come off the raw matches row.
    bestOf: summary?.bestOf ?? 1,
    currentRound: raw.current_round ?? 1,
    redRoundWins: raw.red_round_wins ?? 0,
    blueRoundWins: raw.blue_round_wins ?? 0,
    roundsJson: raw.rounds_json ?? null,
    awaitingRoundAdvance: raw.awaiting_round_advance ?? false,
    // With no summary the tablet does not know: the server still refuses what the Event froze.
    eventOver: summary?.eventOver ?? false,
    ...presentationPartOf(raw, summary),
    decisionEdition: raw.decision_edition,
    rules: raw.rules,
  };
}

/**
 * The team part of the bout. With no summary the switch is not known (`undefined`, and
 * `withHeldMembers` keeps the held one, Call 24); a summary of a server before slice 5 says it is
 * off. `orders` only carries the pair to the tablet's keep (`keepBoutsAskedAt`, Call 25). The
 * weapon per number is read the switch's way (Call 66): `[]` from a summary without it.
 */
function teamPartOf(
  raw: BoutRow,
  summary: BoutSummary | null,
): Pick<
  MatchInfo,
  'redTeam' | 'blueTeam' | 'blindLineUp' | 'orders' | 'seatWeapons' | 'matchWeapons'
> {
  return {
    redTeam: summary ? summary.redTeam : raw.red_team_id ? 'unknown' : null,
    blueTeam: summary ? summary.blueTeam : raw.blue_team_id ? 'unknown' : null,
    blindLineUp: summary ? summary.blindLineUp === true : undefined,
    orders: summary?.orders,
    seatWeapons: summary ? seatWeaponsOf(summary.seatWeapons) : undefined,
    // No summary, or one whose weapons were not read: say nothing, so the held list stays.
    matchWeapons:
      !summary || summary.matchWeapons === 'unknown'
        ? undefined
        : matchWeaponsOf(summary.matchWeapons),
  };
}

/** Not known without a summary: "can be presented" is then the held one (`withHeldMembers`). */
function presentationPartOf(raw: BoutRow, summary: BoutSummary | null) {
  return {
    presentable: summary ? summary.presentable === true : undefined,
    presentationStep: presentationStepOf(raw.presentation_step),
  };
}

/**
 * The bout of a new answer, keeping the rules already held for it when the answer carries none.
 * A started bout's copy never changes, and a scheduled bout's new copy arrives WITH its rules, so
 * an answer without them is a passing server fault: it must not switch a running bout's +3
 * buttons to its Tournament's +2. The rule `labelled` follows for the names, here for the rules;
 * the screen's bout and the kept copy both go through it.
 *
 * `startedUnder`: the copy a Start of this bout names that the server has not taken and may keep
 * (`unsentStarts`, asked BEFORE the read). An answer that still says `scheduled` is then behind
 * the tablet: a change of the rules moved the bout on the server, and its Start, when it lands,
 * puts it back on that copy (`startCopyOf`). Until that answer the bout keeps the rules it started
 * under, with the edition they go with, so the pad decides an End, a round and the winner at the
 * cap as the server will; only when they ARE that copy.
 */
export function withHeldRules(
  answer: MatchInfo,
  held: MatchInfo | null | undefined,
  startedUnder: string | undefined,
): MatchInfo {
  // Before the return below: a held copy with no rules can still hold the members.
  const next = withHeldMembers(answer, held);
  if (!held?.rules || held.id !== next.id) return next;
  if (startedUnder !== undefined && startedUnder === held.rules.id && next.status === 'scheduled') {
    const { rules, decisionEdition } = held;
    return { ...next, rules, decisionEdition };
  }
  return next.rules ? next : { ...next, rules: held.rules };
}

/** A side of the answer, or the held one's members when the answer could not read them. */
function heldSide(
  side: SummaryTeam | undefined,
  teamId: string | null | undefined,
  heldTeam: SummaryTeam | undefined,
  heldTeamId: string | null | undefined,
): SummaryTeam | undefined {
  const sameTeam = typeof teamId === 'string' && teamId === heldTeamId;
  return side === 'unknown' && sameTeam && heldTeam !== undefined ? heldTeam : side;
}

/**
 * The bout of a new answer, keeping the members held for a side the answer could not read
 * ('unknown'), when `held` is the same bout and that side is the same team. Null alone says "this
 * side is no team"; another team keeps nothing. The "Blind line-up" switch and the weapon per
 * number of an answer with no summary (`undefined`) are the held ones (Calls 24, 66), and so is
 * "can be presented": the control does not go in the middle of a presentation. A step left out
 * (`undefined`: a read older than the last press) is the held one. So is the phase of an answer
 * with none: only the summary carries it and a bout's phase never changes, so a null is a summary that
 * did not land, and the plan keeps its phase (call 45 is then the first read's alone). The screen's
 * bout and the kept copy both go through it (`withHeldRules`).
 */
export function withHeldMembers(next: MatchInfo, held: MatchInfo | null | undefined): MatchInfo {
  if (!held || held.id !== next.id) return next;
  const redTeam = heldSide(next.redTeam, next.redTeamId, held.redTeam, held.redTeamId);
  const blueTeam = heldSide(next.blueTeam, next.blueTeamId, held.blueTeam, held.blueTeamId);
  const blindLineUp = next.blindLineUp ?? held.blindLineUp;
  const seatWeapons = next.seatWeapons ?? held.seatWeapons;
  // `null` is "the server said none": it clears the held list; only `undefined` keeps it.
  const matchWeapons = next.matchWeapons === undefined ? held.matchWeapons : next.matchWeapons;
  const phaseType = next.phaseType ?? held.phaseType ?? next.phaseType;
  const presentable = next.presentable ?? held.presentable;
  // `null` is "the server said none", as for the weapons above.
  const presentationStep =
    next.presentationStep === undefined ? held.presentationStep : next.presentationStep;
  const same = redTeam === next.redTeam && blueTeam === next.blueTeam;
  const kept =
    blindLineUp === next.blindLineUp &&
    seatWeapons === next.seatWeapons &&
    matchWeapons === next.matchWeapons &&
    presentable === next.presentable &&
    presentationStep === next.presentationStep;
  if (same && kept && phaseType === next.phaseType) return next;
  return {
    ...next,
    redTeam,
    blueTeam,
    blindLineUp,
    seatWeapons,
    matchWeapons,
    phaseType,
    presentable,
    presentationStep,
  };
}

/**
 * The named members of a side: none for a side that is no team, and none for a side whose members
 * are not known ('unknown' after `withHeldMembers`, or a copy kept before the bout carried them).
 */
export function namedMembers(side: SummaryTeam | undefined): BoutTeamMember[] {
  return typeof side === 'object' && side !== null ? side.members : [];
}

/** The bout on the screen, where it came from, and whether its rules changed under it. */
export interface ShownBout {
  match: MatchInfo;
  /** When the tablet read its copy (ms); null for the server's own answer. */
  readAt: number | null;
  /** The server's answer brought rules of another copy than the screen showed (sticky). */
  rulesChanged: boolean;
}

/** The bout on the screen once the server took a press of its presentation: that step, on that bout. */
export function withPressedStep(
  now: ShownBout | null,
  matchId: string,
  step: PresentationStep | null,
): ShownBout | null {
  if (now?.match.id !== matchId) return now;
  return { ...now, match: { ...now.match, presentationStep: step } };
}

/**
 * The bout the screen shows after a server answer. `now` is what it shows (a copy, the server's
 * last answer, another bout, or nothing); `kept` is the tablet's copy, the held bout when the
 * screen shows none of this bout and a Start waits (a fresh open races its own Start).
 * `tablet` is the tablet's copy whatever waits: a screen that shows none of this bout takes its
 * members for a side the answer could not read ('unknown'), never its rules. A bout opened online
 * is the common case, and its kept copy (the piste read keeps it) names the members.
 *
 * The notice "the organiser changed the rules" lives here, not in the screen: the screen is
 * mounted again when the server's bout replaces the tablet's copy, and a remembered id would go
 * with it. Raised when the rules shown and the rules kept are of two copies, both named; it stays
 * for that bout, and a bout of another id starts without it.
 */
export function nextShown(
  now: ShownBout | null,
  answer: MatchInfo,
  startedUnder: string | undefined,
  kept: MatchInfo | null = null,
  tablet: MatchInfo | null = null,
): ShownBout {
  const same = now?.match.id === answer.id;
  const held = same ? now!.match : kept;
  const match = withHeldRules(same ? answer : withHeldMembers(answer, tablet), held, startedUnder);
  const before = held?.rules?.id;
  const after = match.rules?.id;
  const changed = before !== undefined && after !== undefined && before !== after;
  return { match, readAt: null, rulesChanged: (same && now!.rulesChanged) || changed };
}
