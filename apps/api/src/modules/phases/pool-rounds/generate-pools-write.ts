import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { bergerSchedule } from '@myclash/rules/scheduling';
import { databaseFailed, isUniqueViolation } from '../../../common/database-failed';
import { entrantKindRefusal } from '../../../common/entrant-kind-refusal';
import { callUntilAnswered } from '../call-until-answered';
import { foughtBoutsWouldGo } from '../discard-fought-bouts';
import { DEADLOCK } from './pool-round-writes';
import { laterRoundDrawn } from './round-locks';

/**
 * The one call of `generate_pools` (migrations 0348 and 0352, rulings 1083 and 1088), and the only
 * writer of a generated round 1: the phase it replaces goes, and the new one lands with every Pool, seat
 * and bout, or nothing changes. Every answer that is not `done` throws the 409 the Pools page reads.
 */

/** A Pool to write: who sits in it, and its bouts, each side an entrant id. */
export interface NewPool {
  name: string;
  sortOrder: number;
  members: readonly string[];
  bouts: ReadonlyArray<{ label: string; red: string; blue: string }>;
}

/** The first `poolCount` Pools, their entrants by Pool index in `seats`, and their round robins. */
export function newPools(
  poolCount: number,
  seats: ReadonlyMap<number, readonly string[]>,
): NewPool[] {
  return Array.from({ length: poolCount }, (_, i) => {
    const members = seats.get(i) ?? [];
    // `bergerSchedule` throws for fewer than 2: a Pool of one keeps its seat and has no bout (an
    // explicit `poolCount` over a field of one).
    // The Pool part of the label is its number, never a letter: past 26 Pools the letter was `[`
    // (0313: round 2 goes on from round 1's last number).
    const berger =
      members.length < 2
        ? []
        : bergerSchedule(members.length, { liceLabel: '1', poolLabel: String(i + 1) });
    return {
      name: `Pool ${i + 1}`,
      sortOrder: i,
      members,
      bouts: berger.map((bout) => ({
        label: bout.label,
        red: members[bout.homeIndex]!,
        blue: members[bout.awayIndex]!,
      })),
    };
  });
}

/** `generate_pools`'s answers (0348, 0352). */
type GenerateAnswer =
  | {
      answer: 'done';
      pools: Array<{ id: string; name: string; matchCount: number }>;
    }
  | { answer: 'stale' }
  | { answer: 'later_round_drawn' }
  | { answer: 'count_changed'; fought: number };

/** An unforced press while round 1 stands: the Pools page reads the code and offers to overwrite. */
export const poolPhaseExists = () =>
  new ConflictException({
    code: 'pool_phase_exists',
    message:
      'This Tournament already has its Pools, and they were not changed. Look at them on the Pools page of MyClash.',
  });

/**
 * Another write of the Tournament came first, and this call wrote nothing. Claude says this sentence
 * (the pages have their own), and a draft is closed once it was tried. After a try whose answer was lost,
 * that one may have landed, and been replaced since: the Pools page shows what stands.
 */
const changedMeanwhile = () =>
  new ConflictException({
    code: 'pools_changed_meanwhile',
    message:
      'Somebody else was changing this Tournament at that moment, so nothing was changed. Look at its Pools, then ask for a new draft.',
  });

/** What one press writes. */
export interface PoolsWrite {
  tournamentId: string;
  /** The phase a forced press replaces, or none. */
  replaces: string | null;
  /** The fought bouts that go with it, as the press confirmed them. */
  discard: number;
  matchRulesId: string;
  liceId: string | null;
  config: Record<string, unknown>;
  pools: readonly NewPool[];
  /** The id of the new Pool phase. */
  phaseId: string;
  /** Who pressed, or null. Never undefined: JSON drops the key, and PostgREST finds no such function. */
  actorUserId: string | null;
}

/**
 * The caller names the new phase, once a press: when the answer is lost, the same call is sent again, and
 * the function answers `done` with the Pools that stand already (0352, ruling 1088). The write records the
 * redraw in the history itself. It answers the Pools, in order.
 */
export async function writeGeneratedPools(
  db: SupabaseClient,
  args: PoolsWrite,
  force: boolean,
): Promise<Extract<GenerateAnswer, { answer: 'done' }>['pools']> {
  const { data, error } = await callUntilAnswered('generate_pools', () =>
    db.rpc('generate_pools', {
      p_tournament: args.tournamentId,
      p_replaces: args.replaces,
      p_discard: args.discard,
      p_match_rules: args.matchRulesId,
      p_lice: args.liceId,
      p_config: args.config,
      p_pools: args.pools,
      p_phase: args.phaseId,
      p_actor: args.actorUserId,
    }),
  );
  if (error) {
    // A second press that waited on the first meets its phase.
    const twice = isUniqueViolation(error, 'phases_one_pool_phase_per_round');
    if (twice && !force) throw poolPhaseExists();
    // Two writes waited on each other and Postgres ended this one (0348, THE RACES).
    if (twice || error.code === DEADLOCK) throw changedMeanwhile();
    // The phase trigger's (0322): a format without Pools saved after the door read the Tournament.
    throw entrantKindRefusal(error) ?? databaseFailed('the call of generate_pools', error);
  }
  const answer = data as GenerateAnswer | null;
  switch (answer?.answer) {
    case 'done':
      return answer.pools;
    case 'stale':
      throw changedMeanwhile();
    case 'later_round_drawn':
      throw laterRoundDrawn(1);
    case 'count_changed':
      // Only a call that replaces a phase counts its bouts.
      throw foughtBoutsWouldGo(args.replaces!, answer.fought);
    default:
      throw new Error(`generate_pools answered ${JSON.stringify(data)}`);
  }
}
