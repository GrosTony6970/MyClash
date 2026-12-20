/**
 * The two pool round actions over the real owners (slice S7, ruling 1062.1): what `checkPrepare` and
 * `checkDraw` answer makes an action the draft check takes as it is, and that Apply finds unchanged once the
 * database gave it back. A field an owner gains or loses must not close every draft in silence.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import type { DrawRoundDto } from '../phases/pool-rounds/pool-rounds.dto';
import type { DrawCheck } from '../phases/pool-rounds/round-checks';
import {
  drawDb,
  entrantIds,
  expectNothingSent,
  T,
  type CheckWorld,
} from '../phases/pool-rounds/round-checks.fixtures';
import type { RoundTournament } from './pool-round-action';
import { DRAW_POOL_ROUND, drawRoundAction, readableDrawRound } from './pool-round-draw-action';
import {
  PREPARE_POOL_ROUND,
  prepareRoundAction,
  readablePrepareRound,
} from './pool-round-prepare-action';
import type { RowOwners } from './row-actions';

vi.mock('../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => new Map()),
  tellRoundDrawnLater: vi.fn(),
}));

const TOURNAMENT: RoundTournament = {
  id: T,
  name: 'Longsword Open',
  status: 'running',
  entrantKind: 'individual',
  isPublic: true,
};
const ASK: DrawRoundDto = { how: 'balanced', keepMetApart: true, keepClubsApart: true };
const DRAWN_AT = '2026-12-19T13:00:00.123456+00:00';

/** 8 go Upper, everyone else Lower; round 2 prepared as two Upper Pools and a Lower one. */
const WORLD: CheckWorld = {
  entrants: 12,
  cuts: [{ goOn: 8, by: 'overall', tiers: { lower: null, back: { way: 'places' } } }],
  out: entrantIds(3),
  names: { 'e-04': 'Jean Martin', 'e-05': 'Martin Jean' },
  round2: {
    pools: [
      { number: 5, size: 4, tier: 'upper', placed: 9 },
      { number: 6, size: 4, tier: 'upper', placed: 9 },
      { number: 7, size: 4, tier: 'lower', placed: 9 },
    ],
  },
};

/** The fixture's entrants have short ids; the database's are uuids. */
const uuidOf = (id: string) => `e0000000-0000-4000-8000-0000000000${id.slice(2)}`;
const withUuids = (check: DrawCheck): DrawCheck => {
  const of = (level: DrawCheck['upper']) =>
    level.map((entrant) => ({ ...entrant, entrantId: uuidOf(entrant.entrantId) }));
  return { ...check, upper: of(check.upper), lower: of(check.lower) };
};

const eventTournament = () =>
  mockSupabase({
    tournaments: {
      rows: [
        {
          id: T,
          event_id: 'event-1',
          name: 'Longsword Open',
          status: 'running',
          entrant_kind: 'individual',
          events: { status: 'running', event_kind: 'standard' },
        },
      ],
    },
  }).service as never;

/** The Event's Tournament and the real owners over `w`, as Apply is given them. */
function ground(w: CheckWorld) {
  const world = drawDb(w);
  const owners = {
    boutWrites: {
      checkPrepareRound: world.prepare.checkPrepare.bind(world.prepare),
      checkDrawRound: async (...args: Parameters<typeof world.draw.checkDraw>) =>
        withUuids(await world.draw.checkDraw(...args)),
    },
  } as unknown as RowOwners;
  return { world, owners, db: eventTournament() };
}
/** The action as the draft's jsonb gives it back. */
const stored = (action: object) => JSON.parse(JSON.stringify(action)) as Record<string, unknown>;

describe('a count of fought bouts to discard', () => {
  // The save refuses one, and Apply checks the action again first. This is the last lock: a draft that
  // was stored with one, or that a later change lets through, deletes no bout.
  it('is never sent to the owner, whatever the action holds', async () => {
    const again = { drawnAt: DRAWN_AT, discardScoredResults: 3 };
    const action = {
      kind: 'draw_pool_round',
      tournamentId: T,
      name: 'Longsword Open',
      round: 2,
      ask: { ...ASK, again },
      discardScoredResults: 3,
    };
    const asked = { checkDrawRound: vi.fn(), drawRound: vi.fn() };
    asked.checkDrawRound.mockResolvedValue({ kind: 'individual', upper: [], lower: [], pools: [] });
    const owners = { boutWrites: asked } as unknown as RowOwners;

    const db = eventTournament();
    expect(await DRAW_POOL_ROUND.misfit(db, 'event-1', action, owners, 'u-1')).toEqual({
      changed: true,
    });
    await DRAW_POOL_ROUND.apply(owners, 'event-1', 'u-1', action, db);
    const sent = [T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } }, 'u-1'];
    expect(asked.checkDrawRound.mock.calls).toEqual([sent]);
    expect(asked.drawRound.mock.calls).toEqual([sent]);
  });
});

describe('an action made of what the real owner answers', () => {
  it('a prepared round: no fault, words, and nothing changed at Apply', async () => {
    const { world, owners, db } = ground(WORLD);
    const ask = { poolCount: 1, lower: { poolCount: 1 } };
    const check = await world.prepare.checkPrepare(T, 2, ask);
    const action = stored(prepareRoundAction(TOURNAMENT, 2, ask, check));

    expect(PREPARE_POOL_ROUND.faults(action)).toEqual([]);
    expect(readablePrepareRound(action)).toMatchObject({
      fighters: 9,
      preparedPools: 3,
      // One alone in the Lower level: the Lower Pool goes too.
      pools: [{ number: 5, name: 'Pool 5', size: 8, tier: 'upper' }],
      poolsGone: [
        { name: 'Pool 6', tier: 'upper' },
        { name: 'Pool 7', tier: 'lower' },
      ],
    });
    expect(await PREPARE_POOL_ROUND.misfit(db, 'event-1', action, owners, 'u-1')).toBeNull();
    expectNothingSent(world.db);
  });

  it.each([
    ['a first draw', WORLD, ASK],
    [
      'a draw again',
      { ...WORLD, round2: { ...WORLD.round2!, drawnAt: DRAWN_AT } },
      { ...ASK, again: { drawnAt: DRAWN_AT } },
    ],
    ['a round nobody prepared', { ...WORLD, round2: undefined }, { ...ASK, poolCount: 2 }],
  ])('%s: no fault, words, and nothing changed at Apply', async (_what, w, ask) => {
    const { world, owners, db } = ground(w);
    const check = withUuids(await world.draw.checkDraw(T, 2, ask, 'u-1'));
    const action = stored(drawRoundAction(TOURNAMENT, 2, ask, check));

    expect(DRAW_POOL_ROUND.faults(action)).toEqual([]);
    const words = readableDrawRound(action);
    expect(words).toMatchObject({
      goOn: [
        { name: 'Jean Martin', club: 'Club of e-04' },
        { name: 'Martin Jean', club: 'Club of e-05' },
        { name: 'Entrant 06' },
        { name: 'Entrant 07' },
        { name: 'Entrant 08' },
        { name: 'Entrant 09' },
        { name: 'Entrant 10' },
        { name: 'Entrant 11' },
      ],
      goOnLower: [{ name: 'Entrant 12' }],
      prepared: w.round2 !== undefined,
      again: 'again' in ask,
      told: true,
      // With nothing prepared every bout is new, so none has a time.
      mayMoveReferees: w.round2 !== undefined,
    });
    expect(await DRAW_POOL_ROUND.misfit(db, 'event-1', action, owners, 'u-1')).toBeNull();
    expectNothingSent(world.db);
  });
});
