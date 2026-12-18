/**
 * The world of the reserve's tests (`reserve.service.test.ts`, `reserve.service.team.test.ts`).
 * Round 1 ranked Ann, Ben, Cleo and Dan, best first. Ann and Ben went on to Pool 5 of round 2. With
 * `kind: 'team'` each of them is a team (slice 6 part 2): seats hold `team_id`, and who is out is
 * read from `teams`.
 */
import { vi } from 'vitest';
import { mockSupabase } from '../../../common/testing/supabase-chain';
import { oneRoundAfter } from '../ranking-after.fixtures';
import { ReserveService } from './reserve.service';

export const T = 't-1';
export const RANKED = ['ann', 'ben', 'cleo', 'dan'];

export interface World {
  /** The Pool's round. */
  round?: number;
  /** Seated in round 2. */
  seated?: string[];
  /** Withdrawn. */
  out?: string[];
  /** `pool_seat_replace_refusal`'s answer. */
  held?: string | null;
  /** `replace_pool_seat`'s answer. */
  answer?: string;
  /** Ranked after round 1, but cut before it: under "score first" she may rank high. */
  cutEarlier?: string[];
  /** S2 part 3: the Fighters ranked after round 1, when not Ann to Dan. */
  ranked?: string[];
  /** The level of each seated Fighter's Pool (Upper in Pool 5, Lower in Pool 6). */
  tierOf?: Record<string, 'upper' | 'lower'>;
  /** `pool_seat_replace_refusal`'s answer for one Fighter. */
  heldFor?: Record<string, string>;
  /** `move_up_pool_seat`'s answer. */
  moveUpAnswer?: string;
  /** The ranking after the round before, made from the plain one (a round with levels). */
  after?: (plain: ReturnType<typeof rankingWith>) => unknown;
  /** A team Tournament: Ann, Ben, Cleo and Dan are teams (slice 6 part 2). */
  kind?: 'team';
  /** The read of the Tournament's kind fails. */
  kindReadFails?: boolean;
}

/** The ranking after round 1, those of `cutEarlier` cut before it. */
export function rankingWith(cutEarlier: readonly string[], names: readonly string[] = RANKED) {
  const ranked = oneRoundAfter([...names], [{ poolId: 'pool-1', ids: [...names] }]);
  const rows = ranked.rows.map((row) =>
    cutEarlier.includes(row.entrantId) ? { ...row, lastRound: 0 } : row,
  );
  return { ...ranked, rows };
}

/** The entrants of `w`, those of `w.out` out: Registrations, or teams. */
function entrantsOf(w: World) {
  const out = w.out ?? [];
  const since = (id: string) => (out.includes(id) ? '2026-12-19T12:00:00Z' : null);
  return (w.ranked ?? RANKED).map((id) =>
    w.kind === 'team'
      ? {
          id,
          tournament_id: T,
          out_status: out.includes(id) ? 'withdrawn' : null,
          out_since: since(id),
        }
      : {
          id,
          tournament_id: T,
          status: out.includes(id) ? 'withdrawn' : 'registered',
          out_since: since(id),
        },
  );
}

/** The tables of `w`: the Tournament, Pool 5, the seats of round 2 by level, the entrants. */
export function tablesOf(w: World) {
  const seated = w.seated ?? ['ann', 'ben'];
  const tierOf = w.tierOf ?? {};
  const team = w.kind === 'team';
  return {
    tournaments: w.kindReadFails
      ? { data: null, error: { message: 'the database is away' } }
      : { rows: [{ id: T, entrant_kind: w.kind ?? 'individual' }] },
    pools: {
      rows: [
        {
          id: 'pool-5',
          phase_id: 'r2',
          tier: tierOf['ann'] ?? null,
          phases: { round: w.round ?? 2, tournament_id: T },
        },
      ],
    },
    pool_members: {
      rows: seated.map((id) => ({
        registration_id: team ? null : id,
        team_id: team ? id : null,
        pools: {
          phase_id: 'r2',
          tier: tierOf[id] ?? null,
          name: tierOf[id] === 'lower' ? 'Pool 6' : 'Pool 5',
        },
        'pools.phase_id': 'r2',
      })),
    },
    [team ? 'teams' : 'registrations']: { rows: entrantsOf(w) },
    matches: { rows: [] },
    audit_log: { rows: [] },
  };
}

export function world(w: World = {}) {
  const names = w.ranked ?? RANKED;
  const rpcs: Array<[string, Record<string, unknown>]> = [];
  const answer = (name: string, data: unknown) => (args: Record<string, unknown>) => {
    rpcs.push([name, args]);
    return { data, error: null };
  };
  const supabase = mockSupabase(tablesOf(w), {
    stamp_match_rules: answer('stamp_match_rules', 'copy-1'),
    pool_seat_replace_refusal: (args) => {
      rpcs.push(['pool_seat_replace_refusal', args]);
      const held = w.heldFor?.[String(args['p_out'])] ?? w.held ?? null;
      return { data: held, error: null };
    },
    replace_pool_seat: answer('replace_pool_seat', w.answer ?? 'done'),
    move_up_pool_seat: answer('move_up_pool_seat', w.moveUpAnswer ?? 'done'),
  });
  const plain = rankingWith(w.cutEarlier ?? [], names);
  const after = w.after ? w.after(plain) : plain;
  const rankingAfter = vi.fn(async () => after);
  const service = new ReserveService(
    supabase as never,
    { rankingAfter } as never,
    { sendImmediateBulk: vi.fn() } as never,
  );
  return { service, supabase, rpcs, rankingAfter };
}
