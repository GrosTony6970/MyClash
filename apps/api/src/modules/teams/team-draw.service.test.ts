import type * as Crypto from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import { shuffledWith } from '@myclash/rules/scheduling';
import { dealTeams } from './team-draw-deal';
import {
  ANNA,
  BEN,
  CROWD,
  drawArgs,
  HUGO,
  id,
  membersOf,
  person,
  setup,
  T,
  USER,
  YANN,
  type Row,
} from './team-draw.fixtures';
import { snapshotOf } from './teams.members.composition.fixtures';

/**
 * Team draw's routes (slice 5): Marc ticks the people of his Event and draws teams of three. The
 * list sorts them by today's rating in a weapon; the draw deals them in a snake and sends every
 * team to `draw_teams` in one call. Invented names; a HEMA Ratings id is `h-` and the first name.
 */

vi.mock('node:crypto', async (original) => ({
  ...(await original<typeof Crypto>()),
  randomInt: vi.fn(() => 7),
}));

describe('the draw candidates', () => {
  it('lists the rated from high to low, then the unrated by name; a Person on a team is not listed', async () => {
    const { drawing } = setup({
      // Zed is a Person of another Event: never listed.
      people: [ANNA, BEN, YANN, HUGO, { ...person(5, 'Zed', 'Aaron'), event_id: 'another-event' }],
      slots: [{ tournament_id: T, person_id: HUGO['id'], retired_at: null }],
    });
    const list = await drawing.drawCandidates(T, undefined);
    expect(list).toMatchObject({ size: 3, weapon: 'Longsword', ratingsRead: true });
    expect(list.people).toEqual([
      { personId: ANNA['id'], name: 'Anna Martin', clubLabel: 'Lyon AMHE', rating: 1640 },
      { personId: YANN['id'], name: 'Yann Petit', clubLabel: 'Lyon AMHE', rating: 1580 },
      { personId: BEN['id'], name: 'Ben Roux', clubLabel: 'Lyon AMHE', rating: null },
    ]);
  });

  it('reads each Person with her club and both HEMA Ratings ids', async () => {
    const { db, drawing } = setup();
    await drawing.drawCandidates(T, undefined);
    const PERSON =
      'id, given_name, family_name, club_id, hema_ratings_id, global_persons(hema_ratings_id), clubs(name)';
    // A page of rows, then the empty page that ends the read.
    expect(selectsFor(db.from, 'persons')).toEqual([PERSON, PERSON]);
  });

  // An Event of 1100 people: PostgREST answers 1000 and says nothing. Here it answers two.
  it('lists every Person, and leaves out every one seated, past the rows of one answer', async () => {
    const seat = (p: Row) => ({ tournament_id: T, person_id: p['id'], retired_at: null });
    const { db, drawing } = setup({
      people: [ANNA, BEN, YANN, HUGO, ...CROWD],
      slots: CROWD.slice(0, 15).map(seat),
      maxRows: 2,
    });
    const { people } = await drawing.drawCandidates(T, undefined);
    expect(people.map((p) => p.personId).sort()).toEqual(
      [ANNA, BEN, YANN, HUGO, ...CROWD.slice(15)].map((p) => p['id']).sort(),
    );
    expect(new Set(selectsFor(db.from, 'team_slots'))).toEqual(new Set(['id, person_id']));
    expect(filtersFor(db.from, 'team_slots', 'in')[0]).toEqual(['tournament_id', [T]]);
    expect(filtersFor(db.from, 'team_slots', 'is')[0]).toEqual(['retired_at', null]);
  });

  it('a snapshot that cannot be read: ratingsRead false, every rating null, name order', async () => {
    const failed = { data: null, error: { code: '57014', message: 'secret db text' } as never };
    const { drawing } = setup({ snapshot: failed });
    const list = await drawing.drawCandidates(T, undefined);
    expect(list.ratingsRead).toBe(false);
    expect(list.people.map((p) => [p.name, p.rating])).toEqual([
      ['Hugo Blanc', null],
      ['Anna Martin', null],
      ['Yann Petit', null],
      ['Ben Roux', null],
    ]);
  });

  it('sorts by the weapon asked, in the catalog spelling; a weapon the catalog lacks is none', async () => {
    const { drawing } = setup({ snapshot: snapshotOf({ ben: 1500 } as never, 'rapier') });
    const rapier = await drawing.drawCandidates(T, 'rapier');
    expect(rapier.weapon).toBe('Rapier');
    expect(rapier.people[0]).toMatchObject({ name: 'Ben Roux', rating: 1500 });
    const unknown = await drawing.drawCandidates(T, 'Bardiche');
    expect(unknown).toMatchObject({ weapon: null, ratingsRead: false });
  });
});

describe('the draw', () => {
  const order = CROWD.map((p) => p['id'] as string);

  it('sends six teams of three, dealt in a snake over the order sent, named after the teams held', async () => {
    const { db, drawing } = setup({
      people: CROWD,
      teams: [{ tournament_id: T, name: 'team 2', slug: 'team-2', seed: 4 }],
      draw: () => ({ data: [1, 2, 3, 4, 5, 6].map((n) => id(900 + n)), error: null }),
    });
    const answer = await drawing.draw(T, { personIds: order, mode: 'order', locale: 'en' }, USER);
    const args = drawArgs(db);
    expect(Object.keys(args ?? {}).sort()).toEqual(lastFunctionParams('draw_teams').sort());
    expect(membersOf(args)).toEqual(dealTeams(order, 3).teams);
    expect((args?.['p_teams'] as Row[])[0]).toEqual({
      name: 'Team 3',
      slug: 'team-3',
      seed: 5,
      size: 3,
      members: [order[0], order[11], order[12]].map((p, at) => ({
        person_id: p,
        position: at + 1,
      })),
      ratings: [],
    });
    // Each team's seed is its rank in the deal, after the highest seed held (4): a second draw
    // follows the first in seed order.
    expect((args?.['p_teams'] as Row[]).map((t) => `${t['name']}/${t['seed']}`)).toEqual([
      'Team 3/5',
      'Team 4/6',
      'Team 5/7',
      'Team 6/8',
      'Team 7/9',
      'Team 8/10',
    ]);
    expect(answer).toEqual({
      teamIds: [1, 2, 3, 4, 5, 6].map((n) => id(900 + n)),
      leftOver: [],
      ratingsNotRead: false,
    });
  });

  it("names the teams in the organiser's language, after the highest drawn name in any (ruling 1425)", async () => {
    const { db, drawing } = setup({
      people: CROWD,
      teams: [
        { tournament_id: T, name: 'Team 4', slug: 'team-4', seed: 1 },
        { tournament_id: T, name: 'équipe 2', slug: 'equipe-2', seed: 2 },
      ],
    });
    await drawing.draw(T, { personIds: order.slice(0, 6), mode: 'order', locale: 'fr' }, USER);
    expect((drawArgs(db)?.['p_teams'] as Row[]).map((t) => `${t['name']}/${t['slug']}`)).toEqual([
      'Équipe 5/equipe-5',
      'Équipe 6/equipe-6',
    ]);
  });

  it('"At random" deals the order shuffled with the seed drawn, and names the people left over', async () => {
    const { db, drawing } = setup({ people: [...CROWD, ANNA, BEN] });
    const twenty = [...order, ANNA['id'] as string, BEN['id'] as string];
    const answer = await drawing.draw(T, { personIds: twenty, mode: 'random', locale: 'en' }, USER);
    const shuffled = shuffledWith(twenty, 7);
    expect(membersOf(drawArgs(db))).toEqual(dealTeams(shuffled, 3).teams);
    expect(membersOf(drawArgs(db))).not.toEqual(dealTeams(twenty, 3).teams);
    expect(answer.leftOver).toEqual(shuffled.slice(18));
  });

  it('asks no 409 of a team rule: a Club rule Team 2 breaks still reaches draw_teams', async () => {
    const { db, drawing } = setup({
      tournament: { team_rules: [{ kind: 'club_same', min: 3 }] },
      people: CROWD,
    });
    await drawing.draw(T, { personIds: order.slice(0, 6), mode: 'order', locale: 'en' }, USER);
    expect(drawArgs(db)).toBeDefined();
  });

  it('two people at size 3 make no team: 400 team_draw_too_few, nothing sent', async () => {
    const { db, drawing } = setup();
    const refused = drawing.draw(
      T,
      { personIds: [ANNA['id'], BEN['id']] as string[], mode: 'order', locale: 'en' },
      USER,
    );
    await expect(refused).rejects.toBeInstanceOf(BadRequestException);
    await expect(refused).rejects.toMatchObject({ response: { code: 'team_draw_too_few' } });
    expect(drawArgs(db)).toBeUndefined();
  });

  it('a Tournament with no team size: 400 team_size_required', async () => {
    const { drawing } = setup({ tournament: { team_default_size: null } });
    await expect(
      drawing.draw(
        T,
        { personIds: [ANNA['id'], BEN['id'], YANN['id']] as string[], mode: 'order', locale: 'en' },
        USER,
      ),
    ).rejects.toMatchObject({ response: { code: 'team_size_required' } });
  });

  it('a name taken by a draw at the same moment: written once more, with the names read again', async () => {
    let calls = 0;
    const { db, drawing, teams } = setup({
      people: CROWD,
      draw: () => {
        calls += 1;
        if (calls > 1) return { data: [id(901), id(902)], error: null };
        teams.push({ tournament_id: T, name: 'Team 1', slug: 'team-1' });
        return {
          data: null,
          error: {
            code: '23505',
            message: 'duplicate key value violates unique constraint "teams_tournament_name_key"',
          } as never,
        };
      },
    });
    await drawing.draw(T, { personIds: order.slice(0, 6), mode: 'order', locale: 'en' }, USER);
    expect((drawArgs(db, 0)?.['p_teams'] as Row[]).map((t) => t['name'])).toEqual([
      'Team 1',
      'Team 2',
    ]);
    expect((drawArgs(db, 1)?.['p_teams'] as Row[]).map((t) => t['name'])).toEqual([
      'Team 2',
      'Team 3',
    ]);
  });

  it.each([
    ['team_draw_drawn: the Pools are drawn', 'team_draw_drawn', undefined],
    ['team_draw_full: over the cap', 'team_draw_full', { inCount: 4, drawn: 2, cap: 5 }],
  ])('answers %s as a 409 by its reason', async (message, reason, params) => {
    const { drawing } = setup({
      people: CROWD,
      draw: () => ({
        data: null,
        error: { code: '23514', message, details: JSON.stringify(params ?? {}) } as never,
      }),
    });
    const refused = drawing.draw(
      T,
      { personIds: order.slice(0, 3), mode: 'order', locale: 'en' },
      USER,
    );
    await expect(refused).rejects.toBeInstanceOf(ConflictException);
    await expect(refused).rejects.toMatchObject({
      response: { reason, ...(params ? { params } : {}) },
    });
  });

  it('under a rating rule, sends each member her rating of today with her team', async () => {
    const { db, drawing } = setup({
      tournament: { team_rules: [{ kind: 'member_rating', max: 2000, unratedAs: 0 }] },
    });
    await drawing.draw(
      T,
      { personIds: [ANNA['id'], BEN['id'], YANN['id']] as string[], mode: 'order', locale: 'en' },
      USER,
    );
    expect((drawArgs(db)?.['p_teams'] as Row[])[0]?.['ratings']).toEqual([
      { person_id: ANNA['id'], weapon: 'Longsword', rating: 1640 },
      { person_id: BEN['id'], weapon: 'Longsword', rating: null },
      { person_id: YANN['id'], weapon: 'Longsword', rating: 1580 },
    ]);
  });

  it('under a rating rule with a snapshot that cannot be read: drawn, no rating taken, and said', async () => {
    const failed = { data: null, error: { code: '57014', message: 'secret db text' } as never };
    const { db, drawing } = setup({
      tournament: { team_rules: [{ kind: 'member_rating', max: 2000, unratedAs: 0 }] },
      snapshot: failed,
    });
    const answer = await drawing.draw(
      T,
      { personIds: [ANNA['id'], BEN['id'], YANN['id']] as string[], mode: 'order', locale: 'en' },
      USER,
    );
    expect((drawArgs(db)?.['p_teams'] as Row[])[0]?.['ratings']).toEqual([]);
    expect(answer.ratingsNotRead).toBe(true);
  });

  it('a slug lost again after the one retry: 409 team_name_taken, never a 500', async () => {
    const { drawing } = setup({
      people: CROWD,
      draw: () => ({
        data: null,
        error: {
          code: '23505',
          message: 'duplicate key value violates unique constraint "teams_tournament_slug_key"',
        } as never,
      }),
    });
    const refused = drawing.draw(
      T,
      { personIds: order.slice(0, 3), mode: 'order', locale: 'en' },
      USER,
    );
    await expect(refused).rejects.toBeInstanceOf(ConflictException);
    await expect(refused).rejects.toMatchObject({ response: { reason: 'team_name_taken' } });
  });

  it("a Person on another team: the roster write's 409, naming her and the team", async () => {
    const { drawing } = setup({
      draw: () => ({
        data: null,
        error: {
          code: '23514',
          message: 'team_member_elsewhere: a named Person is on another team of the Tournament',
          details: JSON.stringify({ personId: BEN['id'], teamName: 'Lyon' }),
        } as never,
      }),
    });
    const refused = drawing.draw(
      T,
      { personIds: [ANNA['id'], BEN['id'], YANN['id']] as string[], mode: 'order', locale: 'en' },
      USER,
    );
    await expect(refused).rejects.toMatchObject({
      response: {
        reason: 'team_member_elsewhere',
        params: { teamName: 'Lyon', personName: 'Ben Roux' },
      },
    });
  });

  it('two saves at once seat Ben twice: the 409 reads the clash on any team, a draw naming none', async () => {
    const { db, drawing } = setup({
      slots: [
        { tournament_id: T, person_id: BEN['id'], retired_at: null, teams: { name: 'Lyon' } },
      ],
      draw: () => ({
        data: null,
        error: {
          code: '23505',
          message:
            'duplicate key value violates unique constraint "team_slots_one_team_per_person"',
        } as never,
      }),
    });
    const refused = drawing.draw(
      T,
      { personIds: [ANNA['id'], BEN['id'], YANN['id']] as string[], mode: 'order', locale: 'en' },
      USER,
    );
    await expect(refused).rejects.toMatchObject({
      response: {
        reason: 'team_member_elsewhere',
        params: { teamName: 'Lyon', personName: 'Ben Roux' },
      },
    });
    expect(filtersFor(db.from, 'team_slots', 'neq')).toEqual([]);
  });

  it('writes one audit line: the number of teams and the mode, no person', async () => {
    const { db, drawing } = setup({ people: CROWD });
    await drawing.draw(T, { personIds: order.slice(0, 6), mode: 'order', locale: 'en' }, USER);
    expect(db.writes.filter((w) => w.table === 'audit_log').map((w) => w.row)).toEqual([
      expect.objectContaining({
        actor_user_id: USER,
        action: 'team.draw',
        entity_type: 'tournament',
        entity_id: T,
        payload_json: { teams: 2, mode: 'order' },
      }),
    ]);
  });
});
