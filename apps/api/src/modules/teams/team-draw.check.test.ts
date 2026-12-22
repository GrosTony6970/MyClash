/**
 * What a Team draw will make, asked before it (`checkDraw`, the plan's Task 6): the counts at random, the
 * teams too by rating. It refuses what the draw refuses, through the same first half, and `draw` refuses
 * before it calls the database.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import { dealTeams } from './team-draw-deal';
import {
  ANNA,
  BEN,
  CROWD,
  drawArgs,
  HUGO,
  membersOf,
  setup,
  T,
  USER,
  YANN,
  type Row,
} from './team-draw.fixtures';
import { rejectionOf, snapshotOf } from './teams.members.composition.fixtures';

const ids = (people: Row[]) => people.map((person) => person['id'] as string);
const FOUR = ids([HUGO, BEN, YANN, ANNA]);
const reasonOf = async (call: Promise<unknown>) => {
  const error = await rejectionOf(call);
  return (error as { getResponse?: () => Row }).getResponse?.();
};

describe('checkDraw', () => {
  it('at random: how many teams, of what size, how many stay out, and nobody by team', async () => {
    const { db, drawing } = setup({ people: CROWD });
    const check = await drawing.checkDraw(T, ids(CROWD).slice(0, 17), 'random');
    expect(check).toEqual({ size: 3, teams: 5, leftOver: 2, byRating: null });
    expect(db.writes).toEqual([]);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('by rating: the order of the tab, dealt as `draw` then deals it', async () => {
    // Anna 1640, Yann 1580; Ben and Hugo have no rating, and come by family name.
    const { db, drawing } = setup();
    const { byRating, ...counts } = await drawing.checkDraw(T, FOUR, 'byRating');
    const order = ids([ANNA, YANN, HUGO, BEN]);
    expect(counts).toEqual({ size: 3, teams: 1, leftOver: 1 });
    expect(byRating).toEqual({ order, unrated: 2, ...dealTeams(order, 3) });
    await drawing.draw(T, { personIds: byRating!.order, mode: 'order', locale: 'en' }, USER);
    expect(membersOf(drawArgs(db))).toEqual(byRating!.teams);
  });

  it('by rating with no weapon the catalog knows, or no ratings read: refused with the way out', async () => {
    const noWeapon = setup({ tournament: { weapon: 'Bardiche' } });
    expect(await reasonOf(noWeapon.drawing.checkDraw(T, FOUR, 'byRating'))).toMatchObject({
      reason: 'team_draw_no_weapon',
    });
    const failed = { data: null, error: { code: '57014', message: 'x' } as never };
    const notRead = setup({ snapshot: failed });
    expect(await reasonOf(notRead.drawing.checkDraw(T, FOUR, 'byRating'))).toMatchObject({
      reason: 'team_draw_ratings_not_read',
    });
    expect(await notRead.drawing.checkDraw(T, FOUR, 'random')).toMatchObject({ teams: 1 });
  });

  it('by rating, a person who takes a seat between the two reads: refused, not left out in silence', async () => {
    const slots = [{ tournament_id: T, person_id: BEN['id'], retired_at: null }];
    const { drawing } = setup({ slots, snapshot: snapshotOf({}) });
    expect(await reasonOf(drawing.checkDraw(T, FOUR, 'byRating'))).toMatchObject({
      reason: 'team_member_gone',
    });
  });
});

/** A team of the Tournament with Ben on seat 1. */
const LYON = {
  tournament_id: T,
  name: 'Lyon',
  slug: 'lyon',
  seed: null,
  size: 3,
  team_slots: [
    {
      id: 's-ben',
      position: 1,
      person_id: BEN['id'],
      is_captain: false,
      retired_at: null,
      persons: BEN,
    },
  ],
};
const EMPTY = { ...LYON, team_slots: [] };

describe('a check and the draw refuse the same, before the database is called', () => {
  it.each([
    [
      'a Pool that holds a team',
      { pooled: [{ id: 'pm', team_id: 't', 'pools.phases.tournament_id': T }] },
      { reason: 'team_draw_drawn' },
    ],
    [
      'a bracket that holds one',
      { slotted: [{ id: 'bs', team_a_id: null, team_b_id: 't', 'phases.tournament_id': T }] },
      { reason: 'team_draw_drawn' },
    ],
    [
      'the cap, beside the team still in',
      { tournament: { max_participants: 1 }, teams: [EMPTY] },
      { reason: 'team_draw_full', params: { inCount: 1, drawn: 1, cap: 1 } },
    ],
    [
      'somebody who is on a team',
      { teams: [LYON] },
      {
        reason: 'team_member_elsewhere',
        params: { personName: 'Ben Roux', teamName: 'Lyon' },
      },
    ],
    [
      'somebody who is on an out team',
      { teams: [{ ...LYON, out_status: 'withdrawn' }] },
      { reason: 'team_member_elsewhere' },
    ],
    ['too few people', { tournament: { team_default_size: 5 } }, { code: 'team_draw_too_few' }],
  ])('%s', async (_, world, refusal) => {
    const { db, drawing } = setup(world as never);
    const checked = await reasonOf(drawing.checkDraw(T, FOUR.slice(1), 'random'));
    expect(checked).toMatchObject(refusal);
    const body = { personIds: FOUR.slice(1), mode: 'order', locale: 'en' } as const;
    expect(await reasonOf(drawing.draw(T, body, USER))).toEqual(checked);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(checked!['message']).not.toMatch(/Ben|Lyon/);
  });

  // Three of the four make the team; the last one stays out of the check's deal, and at random the draw
  // deals another order.
  const LAST = [ANNA, HUGO, YANN, BEN];
  const both = async (world: object, by: 'random' | 'byRating') => {
    const { db, drawing } = setup(world as never);
    const checked = await reasonOf(drawing.checkDraw(T, ids(LAST), by));
    const mode = by === 'random' ? 'random' : 'order';
    const drawn = drawing.draw(T, { personIds: ids(LAST), mode, locale: 'en' }, USER);
    expect(await reasonOf(drawn)).toEqual(checked);
    expect(db.rpc).not.toHaveBeenCalled();
    return checked;
  };

  it.each(['random', 'byRating'] as const)(
    '%s: somebody on a team who would stay out is refused by name',
    async (by) => {
      const slots = [{ tournament_id: T, person_id: BEN['id'], retired_at: null }];
      expect(await both({ teams: [LYON], slots }, by)).toMatchObject({
        reason: 'team_member_elsewhere',
        params: { personName: 'Ben Roux', teamName: 'Lyon' },
      });
    },
  );

  it.each(['random', 'byRating'] as const)(
    '%s: somebody no longer on the Event who would stay out is refused',
    async (by) => {
      const away = { ...BEN, event_id: 'another-event' };
      for (const people of [
        [ANNA, HUGO, YANN],
        [ANNA, HUGO, YANN, away],
      ]) {
        expect(await both({ people }, by)).toMatchObject({ reason: 'team_member_gone' });
      }
    },
  );

  it('two people on two teams are named in one refusal, the first as a members save names one', async () => {
    const seat = (person: Row, position: number) => ({
      ...LYON.team_slots[0]!,
      id: `s-${String(person['id'])}`,
      position,
      person_id: person['id'],
      persons: person,
    });
    const nice = { ...LYON, name: 'Nice', slug: 'nice', team_slots: [seat(YANN, 1)] };
    expect(await both({ teams: [LYON, nice] }, 'byRating')).toMatchObject({
      params: {
        personName: 'Yann Petit',
        teamName: 'Nice',
        people: [
          { personName: 'Yann Petit', teamName: 'Nice' },
          { personName: 'Ben Roux', teamName: 'Lyon' },
        ],
      },
    });
  });

  it('asks everybody ticked, on this Event', async () => {
    const { db, drawing } = setup();
    await drawing.checkDraw(T, FOUR, 'random');
    expect(filtersFor(db.from, 'persons', 'in')).toEqual([['id', FOUR]]);
    expect(filtersFor(db.from, 'persons', 'eq')).toEqual([['event_id', ANNA['event_id']]]);
  });

  it('an out team leaves its place under the cap', async () => {
    const out = { ...EMPTY, out_status: 'withdrawn' };
    const { drawing } = setup({ tournament: { max_participants: 1 }, teams: [out] });
    expect(await drawing.checkDraw(T, FOUR, 'random')).toMatchObject({ teams: 1 });
  });

  it('reads the cap with the Tournament', async () => {
    const { db, drawing } = setup();
    await drawing.checkDraw(T, FOUR, 'random');
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      'event_id, entrant_kind, weapon, team_default_size, max_participants, team_rules',
    ]);
  });
});
