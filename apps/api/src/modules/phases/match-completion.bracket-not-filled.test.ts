import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
  type Logger,
} from '@nestjs/common';
import { databaseFailed } from '../../common/database-failed';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type ChainResult,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { BracketAdvanceService } from './bracket-advance.service';
import { MatchCompletionService } from './match-completion.service';
import { withStampedRules } from './match-rules.fixtures';
import { PhasesService } from './phases.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));
const reported = vi.mocked(captureApiException);

/**
 * Ruling 1176: the last Pool bout of a Tournament fills its bracket by itself. When that fails,
 * the failure is reported and the Event's organisers are told: nothing retries it by itself.
 * Hard rule 3: this runs after a scoring pad's bout completion, so nothing escapes it.
 *
 * The club `org-1` has an owner, an admin and an editor; `org-2` has an admin of its own. Only
 * the owner and the admin of `org-1` may press "Auto-populate bracket", so only they are told.
 */

const T = 't-1';
const DOOR = { door: 'phases/auto-populate' };
const TOURNAMENT: SupabaseRow = {
  id: T,
  name: 'Longsword Open',
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  entrant_kind: 'individual',
  event_id: 'event-1',
  events: { organization_id: 'org-1', organizations: { slug: 'blue-club' } },
};
const OTHER_TOURNAMENT: SupabaseRow = {
  ...TOURNAMENT,
  id: 't-2',
  name: 'Sabre Cup',
  event_id: 'event-2',
  events: { organization_id: 'org-2', organizations: { slug: 'red-club' } },
};
const MEMBERS: SupabaseRow[] = [
  { organization_id: 'org-1', user_id: 'u-owner', role: 'owner' },
  { organization_id: 'org-1', user_id: 'u-admin', role: 'admin' },
  { organization_id: 'org-1', user_id: 'u-editor', role: 'editor' },
  { organization_id: 'org-2', user_id: 'u-elsewhere', role: 'admin' },
];
/** The last Pool bout of t-1, and a bout of another Tournament the read must not take. */
const POOL_BOUTS: SupabaseRow[] = [
  { id: 'm-pool', phases: { type: 'pool', tournament_id: T } },
  { id: 'm-other', phases: { type: 'pool', tournament_id: 't-2' } },
];
/** A fetch that failed: supabase-js answers it with no code. */
const NO_ANSWER: ChainResult = { data: null, error: { message: 'fetch failed' } };

/** The populate's own words for a failure among its slots. */
const SLOT_FAULT = new OwnWordsError('the write of bracket_slots: no code');

const TITLE = 'Tableau non rempli / Bracket not filled';
const BODY =
  "Le tableau de Longsword Open n'a pas pu être rempli. Appuyez sur « Remplir le tableau » pour le terminer." +
  ' / The bracket of Longsword Open could not be filled. Press “Auto-populate bracket” to finish it.';
const URL = 'https://admin.myclash.test/org/blue-club/events/event-1/bracket?tournamentId=t-1';

beforeEach(() => {
  reported.mockReset();
  // The failures below are driven on purpose: `databaseFailed`'s own lines stay out of the output.
  quietFailedCalls();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * The error and warn lines of one service's own logger, kept out of the output. Own properties of
 * that logger, not spies: `vi.spyOn` would take over the prototype's spy that `quietFailedCalls`
 * laid, and catch every logger's lines.
 */
function errorLinesOf(service: unknown): string[] {
  const lines: string[] = [];
  const logger = (service as { logger: Logger }).logger;
  logger.error = (line: unknown) => void lines.push(String(line));
  logger.warn = (line: unknown) => void lines.push(String(line));
  return lines;
}

function database(seed: Record<string, TableSeed> = {}) {
  const [tables, functions] = withStampedRules({
    tournaments: { rows: [TOURNAMENT, OTHER_TOURNAMENT] },
    organization_members: { rows: MEMBERS },
    matches: { rows: POOL_BOUTS },
    ...seed,
  });
  return mockSupabase(tables, {
    ...functions,
    account_emails: () => ({
      data: [{ user_id: 'u-owner', email: 'owner@example.test' }],
      error: null,
    }),
  });
}

function completion(
  supabase: ReturnType<typeof mockSupabase>,
  phases: unknown,
  notifications: { sendImmediate: Mock<(job: unknown) => Promise<void>> } = {
    sendImmediate: vi.fn(() => Promise.resolve()),
  },
) {
  const service = new MatchCompletionService(
    supabase as never,
    { assertResultMutationAllowed: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    phases as never,
    undefined,
    undefined,
    notifications as never,
    { get: vi.fn(() => 'myclash.test') } as never,
  );
  // The completion does not wait for the notice (hard rule 3): its sends land on the next turn.
  const run = service.onMatchCompleted.bind(service);
  service.onMatchCompleted = (id) => run(id).finally(() => new Promise((ok) => setImmediate(ok)));
  return { service, sendImmediate: notifications.sendImmediate, errors: errorLinesOf(service) };
}

const NOT_YET = { skipped: 'pools_not_finished', moved: false };
/** The automatic fill keeps a seated out Fighter's seat (ruling 1351). */
const AUTOMATIC_FILL = { silentIfGateNotMet: true, seats: 'keep-seated' };
const failingPopulate = () => ({ populateBracket: vi.fn(() => Promise.reject(SLOT_FAULT)) });

describe('the auto-populate after the last Pool bout fails (ruling 1176)', () => {
  it('reports the fault once, logs it in our words and tells the organisers', async () => {
    const supabase = database();
    const phases = failingPopulate();
    const { service, sendImmediate, errors } = completion(supabase, phases);

    await expect(service.onMatchCompleted('m-pool')).resolves.toBe(false);

    expect(phases.populateBracket).toHaveBeenCalledWith(T, {}, 'system', AUTOMATIC_FILL);
    expect(reported.mock.calls).toEqual([[SLOT_FAULT, DOOR]]);
    expect(errors).toEqual([
      'Auto-populate after bout m-pool failed: the write of bracket_slots: no code',
    ]);
    // The owner and the admin of the Event's club; never the editor, never another club.
    const job = { kind: 'bracket_not_filled', entityId: T, title: TITLE, body: BODY, url: URL };
    expect(sendImmediate.mock.calls).toEqual([
      [{ ...job, userId: 'u-owner', email: 'owner@example.test', emailSubject: TITLE }],
      [{ ...job, userId: 'u-admin', email: null, emailSubject: TITLE }],
    ]);
    expect(selectsFor(supabase.from, 'tournaments')).toEqual([
      'name, event_id, events!inner(organization_id, organizations!inner(slug))',
    ]);
    expect(selectsFor(supabase.from, 'organization_members')).toEqual(['user_id']);
    expect(selectsFor(supabase.from, 'matches')).toEqual(['phases!inner(type, tournament_id)']);
    expect(supabase.rpc).toHaveBeenCalledWith('account_emails', {
      p_user_ids: ['u-owner', 'u-admin'],
    });
  });

  it('reports nothing and tells nobody when the populate only waits for its gate', async () => {
    const phases = { populateBracket: vi.fn(async () => NOT_YET) };
    const { service, sendImmediate, errors } = completion(database(), phases);
    await service.onMatchCompleted('m-pool');

    expect(phases.populateBracket).toHaveBeenCalled();
    expect(reported).not.toHaveBeenCalled();
    expect(sendImmediate).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
  });

  it('a club with nobody to press the button: the notice says so in the log', async () => {
    const editorOnly = { rows: [MEMBERS[2] as SupabaseRow] };
    const { service, sendImmediate, errors } = completion(
      database({ organization_members: editorOnly }),
      failingPopulate(),
    );

    await expect(service.onMatchCompleted('m-pool')).resolves.toBe(false);

    expect(sendImmediate).not.toHaveBeenCalled();
    expect(errors).toEqual([
      'Auto-populate after bout m-pool failed: the write of bracket_slots: no code',
      'The bracket notice of Tournament t-1 has no recipient',
    ]);
  });

  it('a fault not in our words is logged by its kind, never by its text', async () => {
    const fault = new Error('duplicate key value violates unique constraint: Key (name)=(Ada)');
    const phases = { populateBracket: vi.fn(() => Promise.reject(fault)) };
    const { service, sendImmediate, errors } = completion(database(), phases);

    await service.onMatchCompleted('m-pool');

    expect(reported.mock.calls).toEqual([[fault, DOOR]]);
    expect(errors).toEqual(['Auto-populate after bout m-pool failed: Error']);
    expect(sendImmediate).toHaveBeenCalledTimes(2);
  });

  // The controller's call on T13f concern 3: only a fault is reported, as the exception filter does.
  it('a 4xx refusal is logged and told, but not reported', async () => {
    // What `databaseFailed` answers for a row the database refused: a 400 `database_refused`.
    const refusal = databaseFailed('the write of bracket_slots', { code: '23505' });
    const phases = { populateBracket: vi.fn(() => Promise.reject(refusal)) };
    const { service, sendImmediate, errors } = completion(database(), phases);

    await expect(service.onMatchCompleted('m-pool')).resolves.toBe(false);

    expect(refusal).toBeInstanceOf(BadRequestException);
    expect(reported).not.toHaveBeenCalled();
    expect(errors).toEqual(['Auto-populate after bout m-pool failed: BadRequestException']);
    expect(sendImmediate).toHaveBeenCalledTimes(2);
  });

  it('an HttpException of 500 or more is a fault: reported and told', async () => {
    const fault = new ServiceUnavailableException();
    const phases = { populateBracket: vi.fn(() => Promise.reject(fault)) };
    const { service, sendImmediate } = completion(database(), phases);

    await service.onMatchCompleted('m-pool');

    expect(reported.mock.calls).toEqual([[fault, DOOR]]);
    expect(sendImmediate).toHaveBeenCalledTimes(2);
  });

  it('a failed read of the completed bout is caught and reported; it names no Tournament to tell', async () => {
    const phases = { populateBracket: vi.fn(async () => NOT_YET) };
    const { service, sendImmediate, errors } = completion(database({ matches: NO_ANSWER }), phases);

    await expect(service.onMatchCompleted('m-pool')).resolves.toBe(false);

    expect(phases.populateBracket).not.toHaveBeenCalled();
    expect(reported.mock.calls).toEqual([
      [new OwnWordsError('the read of matches: no code'), DOOR],
    ]);
    expect(errors).toEqual([
      'Auto-populate after bout m-pool failed: the read of matches: no code',
    ]);
    expect(sendImmediate).not.toHaveBeenCalled();
  });

  it.each<{
    failure: string;
    seed: Record<string, TableSeed>;
    send: () => Promise<void>;
    reason: string;
  }>([
    {
      failure: 'the send',
      seed: {},
      send: () => Promise.reject(new Error('Connection is closed: redis at 10.0.0.7')),
      reason: ' to 2 of 2 organisers: Error',
    },
    {
      failure: 'the read of the Tournament',
      seed: { tournaments: NO_ANSWER },
      send: () => Promise.resolve(),
      reason: ': the read of tournaments: no code',
    },
    {
      failure: 'the read of the club members',
      seed: { organization_members: NO_ANSWER },
      send: () => Promise.resolve(),
      reason: ': the read of organization_members: no code',
    },
  ])('a failed notice ($failure) is logged in our words, and nothing is thrown', async (c) => {
    const notifications = { sendImmediate: vi.fn(c.send) };
    const { service, errors } = completion(database(c.seed), failingPopulate(), notifications);

    await expect(service.onMatchCompleted('m-pool')).resolves.toBe(false);

    expect(reported).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([
      'Auto-populate after bout m-pool failed: the write of bracket_slots: no code',
      `The bracket notice of Tournament t-1 was not sent${c.reason}`,
    ]);
  });

  it('the populate, the report and the notice all failing: the completion still resolves', async () => {
    reported.mockImplementation(() => {
      throw new Error('Sentry transport down');
    });
    const notifications = { sendImmediate: vi.fn(() => Promise.reject(new Error('down'))) };
    const { service, errors } = completion(database(), failingPopulate(), notifications);

    await expect(service.onMatchCompleted('m-pool')).resolves.toBe(false);

    expect(notifications.sendImmediate).toHaveBeenCalled();
    expect(errors).toEqual([
      'Auto-populate after bout m-pool failed: the write of bracket_slots: no code',
      'Auto-populate after bout m-pool was not reported: Error',
      'The bracket notice of Tournament t-1 was not sent to 2 of 2 organisers: Error',
    ]);
  });
});

/**
 * Ruling 1162, the last step of the same chain: a bye that could not advance. Swallowed, the
 * populate answered "done" and the bye fighters waited with nobody told. Now the failure reaches
 * the populate's caller: the organiser's click gets a 500, the auto-hook reports and tells.
 *
 * Longsword (t-1) has four fighters and no Pools: a bracket of four. The byes are read by the real
 * `BracketAdvanceService`, and that read fails.
 */
describe('a bye that could not advance reaches the populate (ruling 1162)', () => {
  const BRACKET: SupabaseRow = {
    id: 'bracket-1',
    type: 'single_elim',
    config_json: { bracketSize: 4, seedingStrategy: 'snake' },
    tournament_id: T,
    tournaments: TOURNAMENT,
  };
  const R1_SLOTS: SupabaseRow[] = [1, 2].map((position) => ({
    id: `slot-${position}`,
    phase_id: 'bracket-1',
    round: 1,
    position,
    source_a_ref: position === 1 ? 'seed 1' : 'seed 3',
    source_b_ref: position === 1 ? 'seed 4' : 'seed 2',
  }));
  const FIGHTERS: SupabaseRow[] = [1, 2, 3, 4].map((seed) => ({
    id: `reg-${seed}`,
    tournament_id: T,
    status: 'registered',
    seed,
    bib_number: seed,
  }));
  const BYE_FAULT = new OwnWordsError('the read of bracket_slots: no code');

  function seeding(advance: BracketAdvanceService) {
    const supabase = database({
      phases: { rows: [BRACKET] },
      bracket_slots: { rows: R1_SLOTS },
      matches: { rows: POOL_BOUTS },
      registrations: { rows: FIGHTERS },
      audit_log: { rows: [] },
    });
    const phases = new PhasesService(
      supabase as never,
      { placeMatches: vi.fn(() => Promise.resolve()) } as never,
      undefined,
      { assertOrgRole: vi.fn(() => Promise.resolve()) } as never,
      advance,
    );
    return { supabase, phases };
  }

  /** The real service, on a database whose read of the bye slots fails; and its error lines. */
  function failingByes() {
    const advance = new BracketAdvanceService(mockSupabase({ bracket_slots: NO_ANSWER }) as never);
    return { advance, errors: errorLinesOf(advance) };
  }

  it('the bye read failing is thrown to the caller, logged in our words', async () => {
    const { advance, errors } = failingByes();

    await expect(advance.advanceByeSlots('bracket-1')).rejects.toThrow(BYE_FAULT);
    expect(errors).toEqual([
      'Bye advancement failed for phase bracket-1: the read of bracket_slots: no code',
    ]);
  });

  it("an organiser's click gets the fault (a 500), and no audit line says it was populated", async () => {
    const { supabase, phases } = seeding(failingByes().advance);

    const click = phases.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });

    await expect(click).rejects.toThrow(BYE_FAULT);
    await expect(click).rejects.not.toBeInstanceOf(HttpException);
    expect(writesTo(supabase, 'bracket_slots')).toHaveLength(2);
    expect(writesTo(supabase, 'audit_log')).toEqual([]);
  });

  it('the auto-hook reports it and tells the organisers', async () => {
    const { supabase, phases } = seeding(failingByes().advance);
    const { service, sendImmediate } = completion(supabase, phases);

    await expect(service.onMatchCompleted('m-pool')).resolves.toBe(false);

    expect(reported.mock.calls).toEqual([[BYE_FAULT, DOOR]]);
    expect(sendImmediate.mock.calls.map(([job]) => (job as { userId: string }).userId)).toEqual([
      'u-owner',
      'u-admin',
    ]);
  });
});
