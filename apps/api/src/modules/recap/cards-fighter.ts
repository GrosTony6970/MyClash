/**
 * The cards of a Fighter in the individual Tournaments of an Event, as plain functions over rows already read
 * (rulings 1904, 1915 to 1918): places, best win, best number, people met. Every owner of a rule is asked: the
 * result (`boutOutcomes`), the price of an Exchange (`exchangeDeltas`), the board (`boardOf`), the round.
 * The bouts, the places, the wins and the line are a team's too (`cards-team.ts`), by the same rules.
 *
 * No id and no name of an opponent goes into a card.
 */
import {
  type AfterblowMode,
  type BoutOutcome,
  boutOutcomes,
  exchangeDeltas,
  type MatchFormatConfig,
  runsRounds,
  seriesPlan,
} from '@myclash/rules';
import {
  type BoutPlace,
  boutDepth,
  bracketTokenOf,
  isBronzeBout,
} from '@myclash/types/presentation';
import type { RecapCard, RecapScoreLine, RecapStage } from '@myclash/types/recap';
import { boardOf } from '@myclash/types/screen-board';
import { sideKey } from '@myclash/types/side-key';
import { sidesOf } from '../matches/bout-sides';
import { GIVEN_UP_REASONS, wasFought } from '../matches/forfeit-end-reason';
import { matchFormatContext } from '../matches/time-limit-result';
import type { KeptPlacements } from '../tournament-placement/kept-placements.service';
import type { BesideHits, HerBoutRow, HerEntryRow, HitRow, MetRow } from './fighter-reads';
import type { PlaceCandidate, WinCandidate } from './pick-cards';
import { groupedBy } from './recap-reads';

/** One side of a bout: a Fighter's own entry, or the team she fought for (`team`, its name). */
export interface Entrant {
  id: string;
  /** Of a team, its `out_status`: null while it is in. */
  status: string | null;
  tournaments: HerEntryRow['tournaments'];
  team?: string;
}

/** A bout she fought, from her side. */
export interface HerBout {
  id: string;
  entry: Entrant;
  side: 'red' | 'blue';
  /** Null in a bout of teams: it does not say who met whom (ruling 1917). */
  opponentEntryId: string | null;
  outcome: BoutOutcome;
  /** Somebody gave up or was put out, before the Start or after: it is no win to be proud of (ruling 1915). */
  givenUp: boolean;
  /** It ran several rounds, or duels: `hers` and `other` are those won, and it has no line. */
  roundsRun: boolean;
  /** The two numbers of its card. */
  hers: number;
  other: number;
  stage: RecapStage | null;
  depth: number;
  at: string | null;
  row: HerBoutRow;
}

const instantOf = ({ at }: HerBout) => (at === null ? 0 : Date.parse(at));

/** The round, else the Pool. A bout made by hand in a bracket has neither. */
function stageOf(row: HerBoutRow, place: BoutPlace): RecapStage | null {
  const token =
    bracketTokenOf(place) ?? (row.swiss_rounds ? `S${row.swiss_rounds.round_number}` : null);
  const pool = row.pools?.name ?? null;
  return token === null && pool === null ? null : { token, pool, bronze: isBronzeBout(place) };
}

/**
 * By the bout's own copy of its rules, as a team's page asks it (`teamBoutOf`). A bout with no copy fails the whole
 * recap, and that is wanted: every bout holds one (0229, 0230), so it is a fault to hear of, never a guess.
 */
function runsRoundsIn(row: HerBoutRow): boolean {
  const { matchFormat, phaseType, matchNumberLabel } = matchFormatContext(row);
  return runsRounds(seriesPlan({ phaseType, matchNumberLabel }, matchFormat));
}

function herBoutOf(entry: Entrant, row: HerBoutRow): HerBout {
  const { red: redSideId, blue: blueSideId } = sidesOf(row);
  const side = redSideId === entry.id ? 'red' : 'blue';
  const otherSide = side === 'red' ? 'blue' : 'red';
  const outcomes = boutOutcomes({
    winnerSideId: sideKey(row.winner_registration_id, row.winner_team_id),
    redSideId,
    blueSideId,
    endReason: row.end_reason,
  });
  const roundsRun = runsRoundsIn(row);
  const board = boardOf({
    redScore: row.red_score ?? 0,
    blueScore: row.blue_score ?? 0,
    redRoundWins: row.red_round_wins,
    blueRoundWins: row.blue_round_wins,
    // A list says `duels` for a series of duels alone, and prints a best-of's last round. On a card those points
    // would read as the bout's, so a best-of says its rounds won too.
    duels: roundsRun,
  });
  const place: BoutPlace = {
    phaseType: row.phases.type,
    round: row.bracket_slots?.round ?? null,
    position: row.bracket_slots?.position ?? null,
    config: row.phases.config_json,
  };
  return {
    id: row.id,
    entry,
    side,
    opponentEntryId: row[`${otherSide}_registration_id`],
    outcome: outcomes[side],
    givenUp: GIVEN_UP_REASONS.includes(row.end_reason ?? ''),
    roundsRun,
    hers: board[side],
    other: board[otherSide],
    stage: stageOf(row, place),
    depth: boutDepth(place),
    at: row.started_at ?? row.scheduled_at,
    row,
  };
}

/** The bouts she fought, by the clock: their start, else their plan (a result typed from paper has no start). */
export function herBoutsOf(entries: readonly Entrant[], rows: readonly HerBoutRow[]): HerBout[] {
  const entryOf = new Map(entries.map((entry) => [entry.id, entry]));
  return rows
    .filter(wasFought)
    .flatMap((row) => {
      const { red, blue } = sidesOf(row);
      const entry = entryOf.get(red ?? '') ?? entryOf.get(blue ?? '');
      return entry ? [herBoutOf(entry, row)] : [];
    })
    .sort((one, other) => instantOf(one) - instantOf(other) || one.id.localeCompare(other.id));
}

/** The entries that can have a place on the card: she fought there, and was not disqualified (ruling 1925). */
export const placeableOf = (entries: readonly Entrant[], bouts: readonly HerBout[]): Entrant[] =>
  entries.filter(
    ({ id, status }) => status !== 'disqualified' && bouts.some(({ entry }) => entry.id === id),
  );

/** Her place in the Tournament of an entry (`placeableOf`), and how far she went; none when there is neither. */
export function placeCandidateOf(
  entry: Entrant,
  bouts: readonly HerBout[],
  { byEntrantId }: Pick<KeptPlacements, 'byEntrantId'>,
): PlaceCandidate | undefined {
  // By the clock, so of two bouts as far the later one is said: the last Swiss round, not the first.
  const furthest = bouts
    .filter((bout) => bout.entry.id === entry.id)
    .reduce<HerBout | undefined>(
      (best, bout) => (best && best.depth > bout.depth ? best : bout),
      undefined,
    );
  if (!furthest) return undefined;
  // Not decided: it holds nobody.
  const placement = byEntrantId.get(entry.id);
  if (!placement && !furthest.stage) return undefined;
  return {
    depth: furthest.depth,
    place: {
      tournament: entry.tournaments.name,
      weapon: entry.tournaments.weapon,
      team: entry.team ?? null,
      place: placement?.place ?? null,
      of: placement?.totalRanked ?? null,
      reached: furthest.stage,
    },
  };
}

/**
 * The wins that can be her best one (ruling 1915). Her number must be the larger: a result put by hand can give
 * the win to the lower score, and "3–5" is no card to post.
 */
export const winsOf = (bouts: readonly HerBout[]): (WinCandidate & { bout: HerBout })[] =>
  bouts
    .filter(({ outcome, givenUp, hers, other }) => outcome === 'win' && !givenUp && hers > other)
    .map((bout) => ({
      bout,
      depth: bout.depth,
      card: {
        kind: 'bestWin',
        weapon: bout.entry.tournaments.weapon,
        team: bout.entry.team ?? null,
        hers: bout.hers,
        other: bout.other,
        stage: bout.stage,
        at: bout.at,
        line: null,
      },
    }));

/** What a bout's own copy of its rules says of its Exchanges. */
export interface Pricing {
  matchFormat: MatchFormatConfig;
  afterblowMode: AfterblowMode;
}

/** An Exchange as each of the two gained on it. */
interface PricedHit {
  row: HitRow;
  /** Who struck first; null for a double and for no Exchange. */
  striker: 'hers' | 'other' | null;
  hers: number;
  other: number;
}

/** The priced sheet of a bout she fought. */
export interface HerSheet {
  matchFormat: MatchFormatConfig;
  hits: PricedHit[];
}

export function sheetOf(
  { side }: HerBout,
  rows: readonly HitRow[],
  { matchFormat, afterblowMode }: Pricing,
): HerSheet {
  const hits = rows.map((row): PricedHit => {
    const deltas = exchangeDeltas(
      {
        type: row.type,
        firstStrikerColor: row.first_striker_color,
        firstStrikeValue: row.first_strike_value,
        afterblowValue: row.afterblow_value,
      },
      afterblowMode,
      matchFormat.scoringUnit,
    );
    const struck = row.type === 'clean' || row.type === 'afterblow';
    const striker = row.first_striker_color === side ? 'hers' : 'other';
    return {
      row,
      striker: struck && row.first_striker_color !== null ? striker : null,
      hers: deltas[side],
      other: deltas[side === 'red' ? 'blue' : 'red'],
    };
  });
  return { matchFormat, hits };
}

/** "Three wins in a row" is a thing to say; two are not (ruling 1916). */
const A_RUN = 3;
/** "The fastest hit" is one of the first ten seconds (ruling 1916). */
const FASTEST_AT_MOST_MS = 10_000;

/** The longest run. A bout that somebody gave up neither adds to it nor breaks it (ruling 1915). */
function longestRunOf(bouts: readonly HerBout[]): number {
  let [run, longest] = [0, 0];
  for (const { outcome, givenUp } of bouts) {
    if (givenUp) continue;
    run = outcome === 'win' ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

/**
 * The hits up to the first one whose clock is lower than the one before: a Reset or extra time put it back, so the
 * later ones are not "after the start". By their sequence: the read is paged by id.
 */
function beforeClockWentBack(hits: readonly PricedHit[]): PricedHit[] {
  const inOrder = [...hits].sort((one, other) => one.row.sequence - other.row.sequence);
  let last = 0;
  const back = inOrder.findIndex(({ row }) => {
    const time = row.clock_time_ms ?? last;
    if (time < last) return true;
    last = time;
    return false;
  });
  return back === -1 ? inOrder : inOrder.slice(0, back);
}

/** Of a bout scored with the clock stopped, each hit holds the same time: nothing is said of it. */
function fastestIn({ hits }: HerSheet): number[] {
  const times = new Set(hits.flatMap(({ row }) => row.clock_time_ms ?? []));
  if (times.size < 2) return [];
  return beforeClockWentBack(hits).flatMap(({ row, striker, hers }) => {
    const time = row.clock_time_ms;
    const counts = striker === 'hers' && hers > 0 && time !== null && time <= FASTEST_AT_MOST_MS;
    return counts ? [time] : [];
  });
}

/** Her best number (ruling 1916). `sheets` is undefined when they could not be read: only a run is said then. */
export function bestNumberOf(
  bouts: readonly HerBout[],
  sheets: ReadonlyMap<string, HerSheet> | undefined,
): Extract<RecapCard, { kind: 'winsInARow' | 'points' }> | undefined {
  const wins = longestRunOf(bouts);
  if (wins >= A_RUN) return { kind: 'winsInARow', wins, bouts: bouts.length };
  const read = [...(sheets?.values() ?? [])];
  const points = read.flatMap(({ hits }) => hits).reduce((sum, { hers }) => sum + hers, 0);
  if (points <= 0) return undefined;
  // The clock starts again at each round and each duel, so such a bout says none.
  const times = bouts.flatMap(({ id, roundsRun }) => {
    const sheet = roundsRun ? undefined : sheets?.get(id);
    return sheet ? fastestIn(sheet) : [];
  });
  const fastestMs = times.length > 0 ? Math.min(...times) : null;
  return { kind: 'points', points, bouts: bouts.length, fastestMs };
}

/**
 * The line of a bout's score, turned round so that she is red. None for a bout of several rounds or duels: its card
 * says those that were won. Its Exchanges are priced already, the afterblow included.
 */
export function scoreLineOf(
  { entry, roundsRun, row }: HerBout,
  { matchFormat, hits }: HerSheet,
  { penalties, corrections }: BesideHits,
): RecapScoreLine | null {
  if (roundsRun) return null;
  const sideOf = (row: { registration_id: string | null; team_id: string | null }) =>
    sideKey(row.registration_id, row.team_id) === entry.id ? ('red' as const) : ('blue' as const);
  const colourOf = { hers: 'red', other: 'blue' } as const;
  return {
    exchanges: hits.map(({ row: hit, striker, hers, other }) => {
      const [struck, struckBack] = striker === 'hers' ? [hers, other] : [other, hers];
      return {
        sequence: hit.sequence,
        type: hit.type,
        occurredAt: hit.occurred_at,
        clockTimeMs: hit.clock_time_ms,
        scoringSide: striker && colourOf[striker],
        scoreDelta: striker && struck,
        defenderDelta: striker && hit.type === 'afterblow' ? struckBack : null,
      };
    }),
    penalties: penalties.map((card) => ({
      sequence: card.sequence,
      occurredAt: card.occurred_at,
      side: sideOf(card),
      scoreDelta: card.score_delta ?? 0,
    })),
    corrections: corrections.map((row) => ({
      sequence: row.sequence,
      occurredAt: row.occurred_at,
      side: sideOf(row),
      points: row.points,
    })),
    matchFormat,
    phaseType: row.phases.type,
    endReason: row.end_reason,
  };
}

const MOST_CLUBS = 3;

/**
 * The people she fought (ruling 1917), each once: by profile, else by the Event's Person. `metBefore` holds the
 * profiles she had met at an earlier Event; null when she has no profile herself, so nothing says whom she met.
 */
export function peopleMetOf(
  met: readonly MetRow[],
  metBefore: ReadonlySet<string> | null,
): Extract<RecapCard, { kind: 'peopleMet' }> | undefined {
  const people = [
    ...new Map(
      met.flatMap(({ persons }) =>
        persons ? [[persons.global_person_id ?? persons.id, persons] as const] : [],
      ),
    ).values(),
  ];
  if (people.length === 0) return undefined;
  const newOnes =
    metBefore && everyoneHasAProfile(met)
      ? people.filter((person) => !metBefore.has(person.global_person_id ?? '')).length
      : 0;
  const clubs = [
    ...groupedBy(
      people.flatMap(({ clubs: club }) => club ?? []),
      ({ name }) => name,
    ),
  ].map(([name, members]) => ({ name, met: members.length }));
  return {
    kind: 'peopleMet',
    opponents: people.length,
    firstTime: newOnes || null,
    clubs: clubs
      .sort((one, other) => other.met - one.met || one.name.localeCompare(other.name))
      .slice(0, MOST_CLUBS),
  };
}

/** Without that, "for the first time" cannot be said, and nobody asks whom she met before. */
export const everyoneHasAProfile = (met: readonly MetRow[]): boolean =>
  met.every(({ persons }) => !persons || persons.global_person_id !== null);
