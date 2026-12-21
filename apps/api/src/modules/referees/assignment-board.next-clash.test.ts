/**
 * The duties a Fighter loses when her name enters a bout, one after another, judged on the Event as
 * it is now (`nextClash`). Only the board's row read is stubbed: the clock, the commitments, the
 * engine and the checker are the real ones.
 *
 * Saturday: Sabre Pool 1 (two bouts, 10:00 and 10:10), Sabre Swiss round 1 (two bouts at 12:00),
 * Sabre semi-final 1 at 15:00, and Longsword Pool 9 at 15:00 too. Paul fights in Sabre.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import type { Arrival } from './clashing-duties';
import { AssignmentBoardService } from './assignment-board.service';
import { HARD_CODED_DEFAULT_SLOTS } from './staffing.service';

const RULES = {
  enableOwnPoolRule: true,
  enableOwnPoolSpanRule: true,
  enableTwoRolesRule: true,
  workshopConflictWarning: true,
  enforceRefereeNoBackToBack: false,
  refereeRestMinSlots: 0,
  maxBoutsPerDay: 0,
  ratingBasedOrdering: true,
  workloadBalance: false,
  enableCapacityRule: false,
};
const TABLE = 'arbitre_table';

const bout = (
  id: string,
  hhmm: string,
  red: string | null,
  blue: string | null,
  status: string,
) => ({
  id,
  scheduledAt: `2026-12-12T${hhmm}:00.000Z`,
  durationMinutes: 10,
  liceId: null,
  redRegistrationId: red,
  blueRegistrationId: blue,
  status,
});
type Bout = ReturnType<typeof bout>;

const unit = (
  id: string,
  tournamentName: string,
  name: string,
  kind: 'pool' | 'swiss' | 'bracket',
  matches: Bout[],
) => ({
  id,
  name,
  tournamentId: tournamentName,
  tournamentName,
  liceId: null,
  scheduledStart: matches[0]!.scheduledAt,
  scheduledEnd: null,
  kind,
  ...(kind !== 'pool' && { matchIds: matches.map((m) => m.id) }),
  members: [],
  matches,
  roleSlots: [],
});

/** The four units; `over` replaces a bout's fields by id. */
const units = (over: Record<string, Partial<Bout>> = {}) => {
  const b = (id: string, hhmm: string, red: string | null = null, blue: string | null = null) => ({
    ...bout(id, hhmm, red, blue, 'scheduled'),
    ...over[id],
  });
  return [
    unit('pool-1', 'Sabre', 'Pool 1', 'pool', [
      b('p1', '10:00', 'a', 'b'),
      b('p2', '10:10', 'c', 'd'),
    ]),
    unit('swiss-1', 'Sabre', 'S1', 'swiss', [
      b('s1', '12:00', 'a', 'b'),
      b('s2', '12:10', 'c', 'd'),
    ]),
    unit('match-semi', 'Sabre', 'Semi-final 1', 'bracket', [b('semi', '15:00', 'reg-paul')]),
    unit('pool-9', 'Longsword', 'Pool 9', 'pool', [b('l1', '15:00', 'x', 'y')]),
  ];
};

const row = (
  id: string,
  person_id: string,
  on: { pool_id?: string; match_id?: string },
  over: Record<string, unknown> = {},
) => ({
  id,
  person_id,
  pool_id: null,
  match_id: null,
  role: TABLE,
  status: 'assigned',
  auto_assigned: false,
  conflicts_jsonb: [],
  ...on,
  ...over,
});

const referee = (personId: string, rating: number) => ({
  personId,
  userId: null,
  displayName: personId,
  clubLabel: null,
  qualifications: [{ role: TABLE, rating }],
});

const paulEnters = (...matchIds: string[]): Arrival[] => [
  { personId: 'paul', matchIds: new Set(matchIds), knownIn: new Set() },
];

describe('nextClash', () => {
  let service: AssignmentBoardService;

  beforeEach(() => {
    const supabase = mockSupabase({
      workshops: { rows: [] },
      events: { rows: [{ id: 'event-1', start_date: '2026-12-12', timezone: 'UTC' }] },
      event_programme_blocks: { rows: [] },
    });
    service = new AssignmentBoardService(supabase as never, {} as never, {} as never);
  });

  /** The places of every unit of both Tournaments: those every Event has before Staffing is set. */
  const places = (slots = HARD_CODED_DEFAULT_SLOTS) =>
    new Map(
      ['Sabre', 'Longsword'].map((t) => [
        t,
        { pool: slots, swiss: slots, bracket: slots, finals: slots },
      ]),
    );
  const board = (
    assignments: unknown[],
    over: {
      bouts?: Record<string, Partial<Bout>>;
      rules?: Partial<typeof RULES>;
      slotConfigByTournament?: ReturnType<typeof places>;
    } = {},
  ) =>
    vi
      .spyOn(service as unknown as { loadBoardRows: () => Promise<unknown> }, 'loadBoardRows')
      .mockResolvedValue({
        eventId: 'event-1',
        eventTimezone: 'UTC',
        declaredAvailability: new Map(),
        ruleSettings: { ...RULES, ...over.rules },
        tournaments: [],
        phases: [],
        pools: units(over.bouts),
        candidates: [referee('paul', 9), referee('maya', 5), referee('tom', 3)],
        assignments,
        fighterRegistrationIdsByPerson: new Map([['paul', ['reg-paul']]]),
        personIdsByTeam: new Map(),
        slotConfigByTournament: over.slotConfigByTournament ?? places(),
        locked: false,
      });
  const next = (arrivals: Arrival[], handled: string[] = []) =>
    service.nextClash('event-1', arrivals, new Set(handled));

  it('replaces the referee of the bout he now fights in by the best free one', async () => {
    board([row('r1', 'paul', { match_id: 'semi' }), row('r2', 'maya', { pool_id: 'pool-1' })]);
    expect(await next(paulEnters('semi'))).toEqual({
      rowIds: ['r1'],
      unitName: 'Sabre · Semi-final 1',
      cause: 'fights-in-it',
      leaving: { personId: 'paul', role: TABLE },
      taking: { personId: 'maya', dutyRowIds: ['r2'] },
    });
  });

  it('leaves the place empty when no place of the unit takes the role any more (m4)', async () => {
    // Staffing lost its Table place after Paul was given it: Maya would hold a duty no card shows.
    const noTable = places(
      HARD_CODED_DEFAULT_SLOTS.filter((s) => !s.allowedSkillIds.includes(TABLE)),
    );
    board([row('r1', 'paul', { match_id: 'semi' })], { slotConfigByTournament: noTable });
    // Its own cause: the organisers are not told that nobody is free (ruling 1075).
    expect(await next(paulEnters('semi'))).toMatchObject({ rowIds: ['r1'], taking: 'no_place' });
  });

  it('finds the duty he holds in another Tournament at that time', async () => {
    board([row('r1', 'paul', { pool_id: 'pool-9' })]);
    expect(await next(paulEnters('semi'))).toMatchObject({
      rowIds: ['r1'],
      unitName: 'Longsword · Pool 9',
      cause: 'fights-then',
      taking: { personId: 'maya', dutyRowIds: [] },
    });
  });

  it('counts every duty of the Event, the automatic ones too', async () => {
    board([
      row('r1', 'paul', { match_id: 'semi' }),
      row('r2', 'maya', { pool_id: 'pool-9' }, { auto_assigned: true }),
    ]);
    expect((await next(paulEnters('semi')))?.taking).toEqual({ personId: 'tom', dutyRowIds: [] });
  });

  it('takes the whole crew of a Swiss round together: one row per bout', async () => {
    const bouts = { s2: { redRegistrationId: 'reg-paul' } };
    board([row('r1', 'paul', { match_id: 's1' }), row('r2', 'paul', { match_id: 's2' })], {
      bouts,
    });
    expect((await next(paulEnters('s2')))?.rowIds).toEqual(['r1', 'r2']);
  });

  it('one replaced after the first bout of a Swiss round keeps it: the rest is not his duty', async () => {
    const bouts = {
      s1: { status: 'completed' },
      s2: { redRegistrationId: 'reg-paul' },
    };
    board([row('r1', 'paul', { match_id: 's1' }), row('r2', 'maya', { match_id: 's2' })], {
      bouts,
    });
    expect(await next(paulEnters('s2'))).toBeNull();
  });

  it('a Pool staffed bout by bout gives one answer per bout', async () => {
    const bouts = { p1: { redRegistrationId: 'reg-paul' }, p2: { redRegistrationId: 'reg-paul' } };
    board([row('r1', 'paul', { match_id: 'p1' }), row('r2', 'paul', { match_id: 'p2' })], {
      bouts,
    });
    const entered = paulEnters('p1', 'p2');
    expect((await next(entered))?.rowIds).toEqual(['r1']);
    expect((await next(entered, ['r1']))?.rowIds).toEqual(['r2']);
    expect(await next(entered, ['r1', 'r2'])).toBeNull();
  });

  it('does not take someone who holds another role there, the two-roles rule off too', async () => {
    const crew = [
      row('r1', 'paul', { match_id: 'semi' }),
      row('r2', 'maya', { match_id: 'semi' }, { role: 'arbitre_declarant' }),
    ];
    board(crew, { rules: { enableTwoRolesRule: false } });
    expect((await next(paulEnters('semi')))?.taking).toEqual({ personId: 'tom', dutyRowIds: [] });
  });

  it('says that the duty has started: a half fought Pool', async () => {
    const bouts = { p1: { status: 'completed' }, p2: { redRegistrationId: 'reg-paul' } };
    board([row('r1', 'paul', { pool_id: 'pool-1' })], { bouts });
    expect(await next(paulEnters('p2'))).toMatchObject({ rowIds: ['r1'], taking: 'started' });
  });

  it('leaves a duty that is over', async () => {
    const bouts = {
      p1: { status: 'completed' },
      p2: { status: 'voided' },
      semi: { scheduledAt: '2026-12-12T10:00:00.000Z' },
    };
    board([row('r1', 'paul', { pool_id: 'pool-1' })], { bouts });
    expect(await next(paulEnters('semi'))).toBeNull();
  });

  it('leaves the place empty when nobody is free', async () => {
    board([
      row('r1', 'paul', { match_id: 'semi' }),
      row('r2', 'maya', { pool_id: 'pool-9' }),
      row('r3', 'tom', { pool_id: 'pool-9' }, { role: 'arbitre_declarant' }),
    ]);
    expect(await next(paulEnters('semi'))).toMatchObject({ rowIds: ['r1'], taking: null });
  });

  it('keeps a crew the organiser confirmed over "own Pool"', async () => {
    const bouts = { p2: { redRegistrationId: 'reg-paul' } };
    const confirmed = { conflicts_jsonb: [{ code: 'own_pool', label: 'Sabre · Pool 1' }] };
    board([row('r1', 'paul', { pool_id: 'pool-1' }, confirmed)], { bouts });
    expect(await next(paulEnters('p2'))).toBeNull();
  });

  it('leaves his duty on a bout the board no longer shows him in', async () => {
    board([row('r1', 'paul', { match_id: 'semi' })], {
      bouts: { semi: { redRegistrationId: 'reg-marc' } },
    });
    expect(await next(paulEnters('semi'))).toBeNull();
  });

  it('answers null when his name clashes with no duty', async () => {
    board([row('r1', 'paul', { pool_id: 'pool-1' })]);
    expect(await next(paulEnters('semi'))).toBeNull();
  });
});
