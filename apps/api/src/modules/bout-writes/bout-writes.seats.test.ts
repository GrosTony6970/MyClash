/**
 * A seat added, moved or removed, and a bout made by hand, through the one caller of the Pool
 * writers (slice 9, rulings 1375, 1378; Calls 15, 17, 27, 28; Races 6-8, 13, 14). Each write is
 * followed by the re-check of the Tournament's out entrants: a team (or Fighter) out has its new
 * bouts forfeited, including those of a Pool made again after Marc put its bouts back by hand.
 */
import { BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { withStampedRules } from '../phases/match-rules.fixtures';
import { lyonsRecord, NOW, owners, RULES, T, tournamentTables, USER } from './bout-writes.fixtures';
import { seatWorld, type SeatWorld } from './bout-writes.seats.fixtures';
import { BoutWritesService } from './bout-writes.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));
const reported = vi.mocked(captureApiException);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  reported.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The seat edit's scope read: the Pool's Tournament and its kind. */
const POOL_SCOPE = 'phases!inner(tournament_id, tournaments!inner(entrant_kind))';
/** The out teams read (`outTeamsOf`). */
const OUT_TEAMS = 'id, name, tournament_id, out_status, out_since';

const teamsOf = (bout: SupabaseRow) => [bout['red_team_id'], bout['blue_team_id']];
/** Who meets whom, whichever side each is on, in name order. */
const pairs = (bouts: SupabaseRow[]) =>
  bouts.map((b) => (teamsOf(b) as string[]).sort().join('-')).sort();

/** Lyon's records, each whole and then completed; and Lyon's bouts are the completed ones. */
function expectLyonForfeited(w: ReturnType<typeof seatWorld>, lyons: SupabaseRow[]) {
  expect(writesTo(w.db, 'match_forfeits').map((x) => [x.op, x.row])).toStrictEqual(
    lyons.flatMap((bout) => [
      ['insert', lyonsRecord(bout)],
      ['update', expect.anything()], // the result kept on the record
    ]),
  );
  for (const bout of w.bouts()) {
    expect([bout['id'], bout['status']]).toEqual([
      bout['id'],
      teamsOf(bout).includes('lyon') ? 'completed' : 'scheduled',
    ]);
  }
  // The Pool is handed on once (ruling 109).
  expect(w.completion.onMatchCompleted.mock.calls).toEqual([[lyons[0]!['id']]]);
}

describe('ruling 1378: a Pool made again after its bouts of out Lyon were put back by hand', () => {
  it("seating Rennes in Pool 1 forfeits Lyon's three new bouts; the other three stay", async () => {
    const w = seatWorld({
      seats: { 'pool-a': ['lyon', 'paris', 'nice'], 'pool-b': ['metz', 'rouen'] },
      out: ['lyon'],
      putBack: ['lyon'],
    });
    const before = w.boutsOf('lyon').map((b) => b['id']);

    const answer = await w.boutWrites.addPoolMember('pool-a', { teamId: 'rennes' }, USER);

    expect(answer).toEqual({
      poolId: 'pool-a',
      teamId: 'rennes',
      moved: true,
      outFollowFailed: false,
    });
    const poolA = w.bouts().filter((b) => b['pool_id'] === 'pool-a');
    expect(poolA).toHaveLength(6);
    const lyons = w.boutsOf('lyon');
    expect(lyons.map((b) => b['id'])).not.toEqual(expect.arrayContaining(before));
    expect(lyons).toHaveLength(3);
    expectLyonForfeited(w, lyons);
    expect(pairs(poolA.filter((b) => b['status'] === 'scheduled'))).toEqual([
      'nice-paris',
      'nice-rennes',
      'paris-rennes',
    ]);
  });
});

describe('a seat removed while a team is out by its status alone (Race 7)', () => {
  it("removing Rennes makes Pool 1 again, and Lyon's new bouts are forfeited", async () => {
    // Lyon's Take out landed while the Pool's bouts were made: no follow ran, no record.
    const w = seatWorld({
      seats: { 'pool-a': ['lyon', 'paris', 'nice', 'rennes'], 'pool-b': ['metz', 'rouen'] },
      out: ['lyon'],
    });

    const answer = await w.boutWrites.removePoolMember('pool-a', 'rennes', USER);

    expect(answer).toEqual({ poolId: 'pool-a', entrantId: 'rennes', outFollowFailed: false });
    expect(pairs(w.bouts().filter((b) => b['pool_id'] === 'pool-a'))).toEqual([
      'lyon-nice',
      'lyon-paris',
      'nice-paris',
    ]);
    const lyons = w.boutsOf('lyon');
    expect(lyons).toHaveLength(2);
    expectLyonForfeited(w, lyons);
  });
});

describe('a seat edit that writes nothing still follows (Race 13)', () => {
  it("Paris already in Pool 1: moved false, and Lyon's leftover bouts in Pool 2 are forfeited", async () => {
    // An earlier follow was cut short: Lyon is out, its Pool 2 bouts still scheduled.
    const w = seatWorld({
      seats: { 'pool-a': ['paris', 'nice', 'rennes'], 'pool-b': ['lyon', 'metz', 'rouen'] },
      out: ['lyon'],
    });

    const answer = await w.boutWrites.addPoolMember('pool-a', { teamId: 'paris' }, USER);

    expect(answer).toEqual({
      poolId: 'pool-a',
      teamId: 'paris',
      moved: false,
      outFollowFailed: false,
    });
    expect(writesTo(w.db, 'matches').filter((x) => x.op !== 'update')).toEqual([]);
    const lyons = w.boutsOf('lyon');
    expect(lyons.map((b) => b['pool_id'])).toEqual(['pool-b', 'pool-b']);
    expectLyonForfeited(w, lyons);
  });
});

describe('a seat edit refused follows nothing', () => {
  const world = () =>
    seatWorld({
      seats: { 'pool-a': ['paris', 'nice'], 'pool-b': ['metz', 'rouen'] },
      out: ['lyon'],
    });

  it('Lyon, out, is refused a seat: the refusal unchanged, no scope read, no follow', async () => {
    const w = world();
    const follow = vi.spyOn(w.teams, 'followOutTeams');

    const refusal = await w.boutWrites
      .addPoolMember('pool-a', { teamId: 'lyon' }, USER)
      .catch((e: unknown) => e);

    expect(refusal).toBeInstanceOf(BadRequestException);
    expect((refusal as BadRequestException).getResponse()).toEqual({
      code: 'team_is_out',
      message: 'This team is out of the Tournament: bring it back first.',
    });
    expect(selectsFor(w.db.from, 'pools')).not.toContain(POOL_SCOPE);
    expect(follow).not.toHaveBeenCalled();
    expect(w.db.writes).toEqual([]);
  });

  it.each([
    [
      'an add',
      (w: ReturnType<typeof world>) =>
        w.boutWrites.addPoolMember('pool-a', { teamId: 'rennes' }, USER),
    ],
    [
      'a removal',
      (w: ReturnType<typeof world>) => w.boutWrites.removePoolMember('pool-a', 'paris', USER),
    ],
  ])(
    '%s by a caller who is not a club admin: refused, no scope read, no follow',
    async (_, edit) => {
      const w = world();
      const follow = vi.spyOn(w.teams, 'followOutTeams');
      const forbidden = new ForbiddenException('Requires admin');
      w.orgs.assertOrgRole.mockRejectedValue(forbidden);

      await expect(edit(w)).rejects.toBe(forbidden);
      expect(selectsFor(w.db.from, 'pools')).not.toContain(POOL_SCOPE);
      expect(follow).not.toHaveBeenCalled();
      expect(w.db.writes).toEqual([]);
    },
  );
});

describe('a seat edit: the reads after the write (Call 28)', () => {
  it.each<[string, SeatWorld['seats'], (w: ReturnType<typeof seatWorld>) => Promise<unknown>]>([
    [
      'an add',
      { 'pool-a': ['paris', 'nice'], 'pool-b': ['metz', 'rouen'] },
      (w) => w.boutWrites.addPoolMember('pool-a', { teamId: 'rennes' }, USER),
    ],
    [
      'a removal',
      { 'pool-a': ['paris', 'nice', 'rennes'], 'pool-b': ['metz', 'rouen'] },
      (w) => w.boutWrites.removePoolMember('pool-a', 'rennes', USER),
    ],
  ])(
    '%s with nobody out: the scope read and the one out read, nothing else',
    async (_, seats, edit) => {
      const w = seatWorld({ seats });

      await edit(w);

      expect(w.afterWriter()).toEqual(['pools', 'teams']);
      expect(selectsFor(w.db.from, 'pools').at(-1)).toBe(POOL_SCOPE);
      expect(filtersFor(w.db.from, 'pools', 'eq').at(-1)).toEqual(['id', 'pool-a']);
      expect(selectsFor(w.db.from, 'teams').at(-1)).toBe(OUT_TEAMS);
      expect(writesTo(w.db, 'match_forfeits')).toEqual([]);
    },
  );
});

describe('a seat edit whose follow fails after the write landed (Call 27)', () => {
  it('answers the edit with outFollowFailed: true, logged and reported once', async () => {
    const w = seatWorld({
      seats: { 'pool-a': ['lyon', 'paris', 'nice'], 'pool-b': ['metz', 'rouen'] },
      out: ['lyon'],
    });
    vi.spyOn(w.teams, 'followOutTeams').mockRejectedValue(new Error('connection lost'));
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const answer = await w.boutWrites.addPoolMember('pool-a', { teamId: 'rennes' }, USER);

    expect(answer).toEqual({
      poolId: 'pool-a',
      teamId: 'rennes',
      moved: true,
      outFollowFailed: true,
    });
    expect(logged.mock.calls.map(([line]) => line)).toEqual([
      'A seat edit of Pool pool-a: the out entrants did not all follow: Error',
    ]);
    expect(reported.mock.calls).toEqual([
      [new Error('connection lost'), { door: 'bout-writes/out-follow' }],
    ]);
    expect(w.bouts().filter((b) => b['pool_id'] === 'pool-a')).toHaveLength(6);
  });
});

describe('a seat edit whose Pool is gone after the write', () => {
  it('logs a warning, follows nothing, and answers the edit with the flag false', async () => {
    const db = mockSupabase({ pools: { rows: [] } });
    const written = { poolId: 'pool-a', teamId: 'rennes', moved: true };
    const phases = { addPoolTeam: vi.fn(async () => written) };
    const follow = { followOutTeams: vi.fn(), followOutFighters: vi.fn() };
    const boutWrites = new BoutWritesService(
      db as never,
      phases as never,
      {} as never,
      follow as never,
      follow as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const answer = await boutWrites.addPoolMember('pool-a', { teamId: 'rennes' }, USER);

    expect(answer).toEqual({ ...written, outFollowFailed: false });
    expect(phases.addPoolTeam.mock.calls).toEqual([['pool-a', 'rennes', USER]]);
    expect(follow.followOutTeams).not.toHaveBeenCalled();
    expect(follow.followOutFighters).not.toHaveBeenCalled();
    expect(warned.mock.calls.map(([line]) => line)).toEqual([
      'A seat edit of Pool pool-a: its bouts are gone, so no out entrant has any to follow',
    ]);
  });
});

// ── A bout made by hand (Race 8) ────────────────────────────────────────────────

const PHASE = 'phase-1';
const DTO = {
  phaseId: PHASE,
  redRegistrationId: 'anna',
  blueRegistrationId: 'ben',
};
/** The phase's scope read: its Tournament and the Tournament's kind. */
const PHASE_SCOPE = 'tournament_id, tournaments!inner(entrant_kind)';

/** An individual Tournament where `out` are withdrawn; the bout writer is a double. */
function handMadeWorld(out: string[]) {
  const registration = (id: string) => ({
    id,
    tournament_id: T,
    status: out.includes(id) ? 'withdrawn' : 'checked_in',
    out_since: out.includes(id) ? NOW : null,
  });
  const [tables, rpcs] = withStampedRules({
    ...tournamentTables('individual'),
    phases: {
      rows: [
        { id: PHASE, tournament_id: T, type: 'pool', tournaments: { entrant_kind: 'individual' } },
      ],
    },
    registrations: { rows: ['anna', 'ben'].map(registration) },
  });
  const db = mockSupabase(tables, rpcs);
  const { teams, fighters, settle } = owners(db);
  const follow = vi.spyOn(fighters, 'followOutFighters');
  const bout = { id: 'm-new', phase_id: PHASE, status: 'scheduled' };
  const matches = { createMatch: vi.fn(async () => bout) };
  const boutWrites = new BoutWritesService(
    db as never,
    {} as never,
    matches as never,
    fighters,
    teams,
    {} as never,
    {} as never,
    {} as never,
  );
  return { db, matches, follow, settle, bout, boutWrites };
}

describe('a bout made by hand for Anna, withdrawn (Race 8)', () => {
  it("follows the Tournament's out Fighters as Marc, after the scope read of the phase", async () => {
    const w = handMadeWorld(['anna']);

    const answer = await w.boutWrites.createMatch(DTO, USER);

    expect(answer).toEqual({ ...w.bout, outFollowFailed: false });
    expect(w.matches.createMatch.mock.calls).toEqual([[DTO]]);
    expect(w.follow.mock.calls).toEqual([[T, { userId: USER }]]);
    expect(selectsFor(w.db.from, 'phases')).toEqual([PHASE_SCOPE]);
    expect(filtersFor(w.db.from, 'phases', 'eq')).toEqual([['id', PHASE]]);
    // The write, then the scope read, then the follow.
    const [write] = w.matches.createMatch.mock.invocationCallOrder;
    const [scope] = w.db.from.mock.invocationCallOrder;
    const [followed] = w.follow.mock.invocationCallOrder;
    expect(write! < scope! && scope! < followed!).toBe(true);
    expect(w.settle.mock.calls.map(([input]) => input)).toEqual([
      { registrationId: 'anna', tournamentId: T, rules: RULES, actor: { userId: USER } },
    ]);
  });

  it('nobody out: the scope read and the one out read, nothing else', async () => {
    const w = handMadeWorld([]);

    await w.boutWrites.createMatch(DTO, USER);

    expect(queriedTables(w.db.from)).toEqual(['phases', 'registrations']);
    expect(w.settle).not.toHaveBeenCalled();
  });

  it('a refused write follows nothing: the refusal unchanged, no scope read', async () => {
    const w = handMadeWorld(['anna']);
    const refusal = new BadRequestException('A team Tournament takes no bout made by hand');
    w.matches.createMatch.mockRejectedValue(refusal);

    await expect(w.boutWrites.createMatch(DTO, USER)).rejects.toBe(refusal);
    expect(queriedTables(w.db.from)).toEqual([]);
    expect(w.follow).not.toHaveBeenCalled();
  });
});
