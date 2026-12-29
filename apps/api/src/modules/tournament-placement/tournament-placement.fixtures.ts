import { vi } from 'vitest';
import type { RankingSlot } from '@myclash/types';
import type { BracketSideWire } from '@myclash/types/bracket-side';
import { withPicks, type LevelPick } from '@myclash/types/level-picks';
import { DEFAULT_FORMAT, type TournamentFormat } from '@myclash/types/tournament-format';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { lastPartOf, type LastPart } from '../format-progress/last-part';
import { TournamentPlacementService } from './tournament-placement.service';

/** The Fighter the tests follow. */
export const REG = 'reg-1';

/** A Fighter's side of a slot, keyed by its Registration; or a team's, keyed by the team. */
export const side = (
  id: string,
  kind: BracketSideWire['kind'] = 'individual',
): BracketSideWire => ({
  sideId: id,
  kind,
  registrationId: kind === 'individual' ? id : null,
  teamId: kind === 'team' ? id : null,
  name: id,
  clubAbbrev: null,
  colour: kind === 'team' ? 'green' : null,
});

/** A bout of the bracket, as the bracket read sends the fields the ranking reads. */
export const bout = (
  id: string,
  [round, position]: [number, number],
  [red, blue]: [BracketSideWire, BracketSideWire],
  [redScore, blueScore]: [number, number],
  winner: string | null,
): RankingSlot => ({
  id,
  round,
  position,
  status: winner ? 'completed' : 'running',
  redSideId: red.sideId,
  blueSideId: blue.sideId,
  winnerSideId: winner,
  red,
  blue,
  redScore,
  blueScore,
});

/** Bracket slot for a Final at round 2; `winner` null = not decided yet. */
export const finalSlot = (winner: string | null) =>
  bout('slot-final', [2, 1], [side(REG), side('reg-2')], winner ? [5, 2] : [1, 1], winner);

const STANDINGS = {
  rows: [
    { entrantId: REG, displayName: 'Me', rank: 1, club: null, stats: { score: 9 } },
    { entrantId: 'reg-2', displayName: 'Them', rank: 2, club: null, stats: { score: 3 } },
  ],
};

/** Pools, then nothing: the last pool round decides. */
export const POOLS_ONLY: TournamentFormat = { ...DEFAULT_FORMAT, ending: 'none' };
export const TWO_ROUNDS: TournamentFormat = {
  ...POOLS_ONLY,
  poolRounds: 2,
  cuts: [{ goOn: 2, by: 'overall', tiers: null }],
  ranking: 'last-round',
};
export const SWISS_ONLY: TournamentFormat = { ...POOLS_ONLY, start: 'pools-swiss' };

/** Swiss, then a bracket, with no Pools. */
export const SWISS_THEN_BRACKET: TournamentFormat = {
  ...DEFAULT_FORMAT,
  start: 'swiss',
  ending: 'single_elim',
};

type SwissRowDouble = {
  entrantId: string;
  displayName: string;
  rank: number;
  levelRank?: number;
  club: null;
};
const ONE_ROW: SwissRowDouble[] = [
  { entrantId: 'reg-2', displayName: 'Them', rank: 1, club: null },
];

/** A Swiss phase of three rounds, finished or one round short. */
const swissOf = ({ finished, rows = ONE_ROW }: NonNullable<ServiceOptions['swiss']>) => ({
  getSwissStandings: vi.fn().mockResolvedValue({
    phaseId: 'swiss-1',
    finalized: false,
    roundCount: 3,
    roundsCompleted: finished ? 3 : 2,
    rows,
  }),
});

export interface ServiceOptions {
  /** The rows of `level_picks`, newest first. */
  picks?: SupabaseRow[];
  slots: unknown[];
  openMatches: number;
  standingsRows?: { rows: unknown[] };
  rounds?: Array<{ round: number; drawnAt: string | null }>;
  format?: TournamentFormat;
  rankingFails?: boolean;
  /** A Swiss phase, finished or not, and its standings. */
  swiss?: { finished: boolean; rows?: SwissRowDouble[] };
  /** The shared check's answer; by default the format's last part, over when no bout is open. */
  progress?: { over: boolean; lastPart: LastPart | null; livePhaseId?: string | null };
}

type PoolPhase = { id: string; round: number; drawnAt: string | null; config: object };

/**
 * The shared check, doubled as the real one answers: a part not made (or a pool round prepared,
 * not drawn) is not over; the phase to follow is the Swiss phase or the last Pool phase.
 */
function progressDouble(opts: ServiceOptions, phases: PoolPhase[]) {
  const lastPart = lastPartOf(opts.format ?? DEFAULT_FORMAT);
  const exists =
    lastPart.kind === 'bracket'
      ? opts.slots.length > 0
      : lastPart.kind === 'swiss'
        ? !!opts.swiss?.finished
        : phases.some((p) => p.round === lastPart.round && (p.round === 1 || p.drawnAt !== null));
  const answer = opts.progress ?? { over: opts.openMatches === 0 && exists, lastPart };
  const livePhaseId = answer.lastPart?.kind === 'swiss' ? 'swiss-1' : (phases.at(-1)?.id ?? null);
  return { lastPartOver: vi.fn().mockResolvedValue({ livePhaseId, ...answer }) };
}

const picksOf = (opts: ServiceOptions): LevelPick[] =>
  (opts.picks ?? []).map((row) => ({
    kind: row['kind'] as LevelPick['kind'],
    groups: (row['groups'] as Array<{ registrationIds: string[] }>).map((g) => g.registrationIds),
  }));

function rankingDouble(opts: ServiceOptions, phases: PoolPhase[]) {
  return {
    rankingAfter: opts.rankingFails
      ? vi.fn().mockRejectedValue(new Error('the read of matches: timeout'))
      : vi.fn().mockResolvedValue({
          format: opts.format ?? DEFAULT_FORMAT,
          phases,
          // As the real service answers: the organiser's order laid over the rows.
          rows: withPicks((opts.standingsRows ?? STANDINGS).rows as never[], picksOf(opts)),
          roundOver: opts.openMatches === 0,
        }),
  };
}

/**
 * The service over a bracket read and the ranking over the pool rounds. `openMatches` is how many
 * bouts of the round ranked are still to fight; `rounds` are the Pool phases (round 1, drawn, by
 * default); `format` the stored format (one round, then a bracket, by default).
 */
export function makeService(opts: ServiceOptions) {
  const phases = (opts.rounds ?? [{ round: 1, drawnAt: null }]).map(({ round, drawnAt }) => ({
    id: `r${round}`,
    round,
    drawnAt,
    config: {},
  }));
  const supabase = mockSupabase({
    level_picks: { rows: opts.picks ?? [] },
    phases: {
      rows: [
        ...phases.map((p) => ({
          id: p.id,
          tournament_id: 'tournament-1',
          type: 'pool',
          round: p.round,
          drawn_at: p.drawnAt,
        })),
        ...(opts.swiss ? [{ id: 'swiss-1', tournament_id: 'tournament-1', type: 'swiss' }] : []),
      ],
    },
  });
  const bracket = { getTournamentBracket: vi.fn().mockResolvedValue({ slots: opts.slots }) };
  const rounds = rankingDouble(opts, phases);
  const service = new TournamentPlacementService(
    supabase as never,
    bracket as never,
    rounds as never,
    progressDouble(opts, phases) as never,
    (opts.swiss && swissOf(opts.swiss)) as never,
  );
  return Object.assign(service, { spies: { rankingAfter: rounds.rankingAfter } });
}
