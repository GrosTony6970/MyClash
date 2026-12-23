import { NotFoundException } from '@nestjs/common';
import { createTranslator, messages } from '@myclash/i18n';
import { bracketToken, extractBronzeMatch, roundTokenLabel } from '@myclash/types';
import type { BracketSlotWire } from '@myclash/types/bracket-side';
import type { PoolRound, PoolTier } from '@myclash/types/tournament-format';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import type { McpRefusal } from './mcp-answer';
import { mcpBoardOf, type McpDuels } from './duel-board';
import { poolTableRows, type PoolTables } from '../../pool-standings/pool-table-rows';
import { noEventRefusal, noTournamentRefusal, readableEventBySlug } from './readable-event';

/**
 * Said on a draft Tournament only: the public read hides its Pools and bracket from everyone, its
 * organiser too, so an empty answer is not "there are none". The words are the same whether it has
 * any: a member who is no organiser reads this Tournament too, and must learn nothing new.
 */
export const DRAFT_NOTE =
  'This Tournament is a draft: its Pools and its bracket, if it has any, are not shown here until it ' +
  'is published. find_matches gives its bouts, to those whom its organiser lets ask about it.';

export interface TournamentStandingsAnswer {
  tournament: { name: string; status: string };
  /** Only on a draft Tournament: why `pools` and `bracket` are empty. */
  note?: string;
  /** The pool round the tables are of (S2 part 2); null when no Pool is shown. */
  poolRound: number | null;
  pools: {
    name: string;
    /** The Pool's level in a round with levels (S2 part 3); absent in any other. */
    tier?: PoolTier;
    status: string;
    rows: {
      rank: number;
      name: string;
      club: string | null;
      /** The ruleset's own columns by their header label (Wins, Doubles, Score...). */
      stats: Record<string, number | string>;
    }[];
  }[];
  /**
   * Set when the Tournament runs a Swiss phase. Its round standings are not listed: only that it
   * runs Swiss and how far it is.
   */
  swiss: { rounds: number; roundsCompleted: number } | null;
  bracket: {
    round: string;
    fights: {
      red: string | null;
      blue: string | null;
      winner: string | null;
      /** A bout fought as a series of duels: its duels won, or while it runs the running duel's
       *  points (then `duels.running` names the duel). */
      score: { red: number | null; blue: number | null } | null;
      /** Only on a bout fought as a series of duels. */
      duels?: McpDuels<{ red: number; blue: number }>;
      status: string;
    }[];
  }[];
}

/** The slice of the public standings this tool reads; the rest holds registration ids. */
interface PublicStandings {
  tournament: { id: string; name: string; status: string };
  pools: unknown[];
  bracketSize?: number;
  wbRounds?: number | null;
  lbRounds?: number | null;
  phaseType?: string;
  swissPhaseId?: string | null;
  swissRoundCount: number;
  swissRoundsCompleted: number;
  /** The bracket read's own slot type, so a field renamed on the wire breaks this read. */
  bracketSlots: Pick<
    BracketSlotWire,
    | 'round'
    | 'position'
    | 'redFighterName'
    | 'blueFighterName'
    | 'redScore'
    | 'blueScore'
    | 'redRoundWins'
    | 'blueRoundWins'
    | 'duels'
    | 'currentRound'
    | 'duelCount'
    | 'winnerSideId'
    | 'redSideId'
    | 'blueSideId'
    | 'status'
  >[];
}

const english = createTranslator(messages.en);

/**
 * A round named as the app names it: the match-code token (`SF`, `LB2`, `GF`, `PI`) from
 * `bracketToken`, in English through `roundTokenLabel`. A round the token cannot name is numbered.
 */
function roundLabel(round: number, s: PublicStandings): string {
  const token = bracketToken({
    bracketRound: round,
    bracketSize: s.bracketSize ?? null,
    wbRounds: s.wbRounds ?? null,
    lbRounds: s.lbRounds ?? null,
  });
  const descriptor = roundTokenLabel(token);
  return descriptor ? english(descriptor.key, descriptor.params) : `Round ${round}`;
}

/** The bracket by round, the bronze bout as its own last round, as the public page shows it. */
function toBracket(s: PublicStandings): TournamentStandingsAnswer['bracket'] {
  const { bronze, mainSlots } = extractBronzeMatch(s.bracketSlots, s.phaseType);
  const rounds = new Map<number, PublicStandings['bracketSlots']>();
  for (const slot of mainSlots) rounds.set(slot.round, [...(rounds.get(slot.round) ?? []), slot]);
  const named = [...rounds.entries()]
    .sort(([a], [b]) => a - b)
    .map(([round, slots]) => ({ round: roundLabel(round, s), slots }));
  if (bronze) named.push({ round: english('common.bracket.bronzeMatch'), slots: [bronze] });
  return named.map(({ round, slots }) => ({
    round,
    fights: slots
      .sort((a, b) => a.position - b.position)
      .map((slot) => {
        // By side key: a team bout records its winner as a team, never as a Registration.
        const won = slot.winnerSideId;
        const winner =
          won === null
            ? null
            : won === slot.redSideId
              ? slot.redFighterName
              : won === slot.blueSideId
                ? slot.blueFighterName
                : null;
        const scored = slot.redScore !== null || slot.blueScore !== null;
        const red = slot.redScore ?? 0;
        const blue = slot.blueScore ?? 0;
        // A duel bout: the screens' board (call 44); any other bout: its scores, as before.
        const board = slot.duels ? mcpBoardOf({ ...slot, redScore: red, blueScore: blue }) : null;
        return {
          red: slot.redFighterName,
          blue: slot.blueFighterName,
          winner,
          score: scored ? (board?.score ?? { red: slot.redScore, blue: slot.blueScore }) : null,
          ...(scored && board?.duels ? { duels: board.duels } : {}),
          status: slot.status,
        };
      }),
  }));
}

/**
 * A Tournament's public pool tables and bracket: what `/e/<slug>/t/<slug>` shows. The Event is
 * gated first so an unknown or hidden Event gets the Event's refusal. The standings service then
 * gates the Tournament (a draft one is a NotFound); that is the only error read as "unknown".
 */
export async function tournamentStandings(
  eventSlug: string,
  tournamentSlug: string,
  caller: McpCaller,
  deps: McpToolDeps,
  round?: PoolRound,
): Promise<TournamentStandingsAnswer | McpRefusal> {
  const event = await readableEventBySlug(eventSlug, caller, deps);
  if (!event) return noEventRefusal(eventSlug);

  const reader = { userId: caller.userId, staff: null };
  let standings: PublicStandings;
  try {
    standings = (await deps.events.getPublicTournamentStandings(
      event.slug,
      tournamentSlug,
      reader,
    )) as unknown as PublicStandings;
  } catch (error) {
    if (error instanceof NotFoundException) return noTournamentRefusal(tournamentSlug, event);
    throw error;
  }

  // The public page's win/loss tables come from the pool-standings read, not from the payload
  // above (its pools carry members only). The Tournament was gated by the call above; a
  // Tournament with no pools shown has no table to read.
  const tables =
    standings.pools.length > 0
      ? ((await deps.poolStandings.getPoolStandings(
          standings.tournament.id,
          'by-pool',
          round ?? 'shown',
        )) as PoolTables)
      : null;
  return {
    tournament: { name: standings.tournament.name, status: standings.tournament.status },
    ...(standings.tournament.status === 'draft' ? { note: DRAFT_NOTE } : {}),
    poolRound: tables?.pools[0]?.round ?? null,
    pools: tables ? poolTableRows(tables) : [],
    swiss: standings.swissPhaseId
      ? {
          rounds: standings.swissRoundCount,
          roundsCompleted: standings.swissRoundsCompleted,
        }
      : null,
    bracket: toBracket(standings),
  };
}
