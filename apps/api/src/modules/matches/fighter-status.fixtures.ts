import { vi } from 'vitest';
import type { ChainResult, RecordedWrite } from '../../common/testing/supabase-chain';
import { PenaltiesService } from '../penalties/penalties.service';
import { MatchForfeitsService } from './match-forfeits.service';
import { settleRules } from './fighter-settle-rpc';
import {
  FighterStatusService,
  type SettleInput,
  type SettleResult,
} from './fighter-status.service';

/** The collaborators of a real `FighterStatusService`, each a recording double. */
export function statusCollaborators(opts: { eventOpen?: boolean } = {}) {
  return {
    clock: {
      getClockState: vi.fn(async (_matchId: string) => ({ status: 'idle' })),
      clockAction: vi.fn(async (_matchId: string, _action: string, ..._rest: unknown[]) => ({})),
    },
    scoring: { recomputeMatchScore: vi.fn(async (_matchId: string) => undefined) },
    matchCompletion: {
      onMatchCompleted: vi.fn(async (_matchId: string) => false),
      onBoutPutBack: vi.fn(async (_matchId: string) => undefined),
      pistesMoveOn: vi.fn((_matchIds: readonly string[]) => undefined),
    },
    frozen: {
      tournamentResultsOpen: vi.fn(async (_id: string, _userId?: string) => opts.eventOpen ?? true),
    },
  };
}

/** The real `FighterStatusService` over `db`, with the collaborators `statusCollaborators` made. */
export const fighterStatusOver = (
  db: unknown,
  deps: ReturnType<typeof statusCollaborators> = statusCollaborators(),
) =>
  new FighterStatusService(
    db as never,
    deps.clock as never,
    deps.scoring as never,
    deps.matchCompletion as never,
    deps.frozen as never,
  );

/** `MatchForfeitsService` over `db` with no optional collaborator, and the status settle. */
export const forfeitsOver = (db: unknown, status: FighterStatusService = fighterStatusDouble()) =>
  new MatchForfeitsService(
    db as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    status,
  );

/** `PenaltiesService` over `db` with the collaborators named, and the status settle. */
export const penaltiesOver = (
  db: unknown,
  deps: { scoring?: unknown; frozen?: unknown; forfeits?: unknown; status?: unknown } = {},
) =>
  new PenaltiesService(
    db as never,
    deps.scoring as never,
    deps.frozen as never,
    undefined,
    deps.forfeits as never,
    undefined,
    (deps.status ?? fighterStatusDouble()) as FighterStatusService,
  );

/** One settle a door asked for: what it named, and the writes made before it. */
export interface SettledCall {
  input: SettleInput;
  writesBefore: RecordedWrite[];
}

/**
 * The status settle a test hands every service that settles (`MatchForfeitsService`,
 * `PenaltiesService`, `RegistrationsService`): it answers "nothing moved" and records each call,
 * in order, with the writes `writes()` held at that moment, so a test of a door can name what it
 * settled and after which of its own writes (`calls`). A test of WHAT the database is asked builds
 * the real `FighterStatusService` over an `.rpc` double instead (`settleRpc`); what the database
 * answers is probe check 16's (`scripts/lib/fighter-status-probe.mjs`).
 */
export function fighterStatusDouble(
  answer: SettleResult = {
    before: 'registered',
    after: 'registered',
    forfeited: 0,
    broughtBack: 0,
    moved: false,
  },
  writes: () => RecordedWrite[] = () => [],
) {
  const calls: SettledCall[] = [];
  const settle = vi.fn(async (input: SettleInput): Promise<SettleResult> => {
    calls.push({ input, writesBefore: [...writes()] });
    return answer;
  });
  // A Swiss door's reopen (rulings 127, 129).
  const followReopenedSwissPhase = vi.fn(() => Promise.resolve());
  return Object.assign({ settle, followReopenedSwissPhase } as unknown as FighterStatusService, {
    settle,
    followReopenedSwissPhase,
    calls,
  });
}

/**
 * What a door asked the status settle last, as the database reads it: whether a 1st and a 2nd
 * live black card put the Fighter out. Undefined when it handed no rules (it read them itself).
 */
export const cardsPutOut = ({ status }: { status: ReturnType<typeof fighterStatusDouble> }) => {
  const rules = status.calls.at(-1)?.input.rules;
  return rules ? settleRules(rules) : undefined;
};

/** One call of `settle_fighter_status`: its arguments, and the writes made before it. */
export interface SettleCall {
  args: Record<string, unknown>;
  writesBefore: RecordedWrite[];
}

/**
 * The `.rpc` answer of `settle_fighter_status` for a `mockSupabase` double: it records each call
 * into `calls` with the writes `writes()` holds at that moment (the order a door claims: its cause
 * written, then settled), and answers `answer` (a refusal: `{ error }`).
 */
export function settleRpc(
  calls: SettleCall[],
  writes: () => RecordedWrite[],
  answer: ChainResult = { data: { before: 'checked_in', after: 'checked_in' }, error: null },
) {
  return {
    settle_fighter_status: (args: Record<string, unknown>): ChainResult => {
      calls.push({ args, writesBefore: [...writes()] });
      return answer;
    },
    ...swissRpc([], writes),
  };
}

/**
 * The Swiss functions the reconcile calls (0244), for a double whose Fighter is in no Swiss phase
 * unless the test seeds one: each call recorded into `calls` (its `fn` named in its args) with the
 * writes made before it, a withdraw and a put-back answered as done, and no phase over unless
 * named in `over`.
 */
export function swissRpc(
  calls: SettleCall[],
  writes: () => RecordedWrite[] = () => [],
  over: string[] = [],
) {
  const recorded =
    (fn: string, answer: (args: Record<string, unknown>) => unknown) =>
    (args: Record<string, unknown>): ChainResult => {
      calls.push({ args: { fn, ...args }, writesBefore: [...writes()] });
      return { data: answer(args), error: null };
    };
  return {
    swiss_withdraw: recorded('swiss_withdraw', () => ({ withdrawnAtRound: 2, changed: true })),
    swiss_put_back: recorded('swiss_put_back', () => ({ status: 'put_back', missedRounds: [] })),
    swiss_phase_over: recorded('swiss_phase_over', (args) =>
      over.includes(args['p_phase'] as string),
    ),
  };
}
