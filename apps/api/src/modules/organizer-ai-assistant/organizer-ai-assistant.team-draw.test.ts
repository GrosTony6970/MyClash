/**
 * `draw_teams` in the draft engine (slice S9; rulings 1078, 1080.10), through the real owner of the draw over
 * seeded rows: what the draft holds, what the yes makes and reports, and what it leaves in the logs.
 */
import { HttpException, Logger } from '@nestjs/common';
import type { DraftReport } from '@myclash/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { EVENT_CHANGED } from './event-actions';
import { resetHarness, TOURNAMENT_1 } from './organizer-ai-assistant.harness';
import { DRAFTS, EVENT } from './organizer-ai-assistant.row-drafts.fixtures';
import { P, type Who } from './team-drafts.fixtures';
import { DRAW_TEAMS, drawTeamsAction, type DrawAsk } from './team-draw-action';
import type { DrawDraft, DrawOrder } from './team-draw-draft';
import { TEAMS_CHANGED_MEANWHILE, TEAMS_OVER } from './team-kinds';
import { applying, rostersOf, teamGround, type World } from './teams-save.fixtures';

beforeEach(resetHarness);

/** Four people on no team: one team of 3, and one stays out. */
const FOUR: Who[] = ['zoe', 'nils', 'jeanParis', 'jeanLyon'];
const RATED: World = { rated: { zoe: 1700, jeanParis: 1650, nils: 1600 } };

async function draftIn(world: World, ask: Partial<DrawAsk> = {}): Promise<DrawDraft> {
  const { db, owners, ground } = await teamGround(world);
  const built = await drawTeamsAction({ db, owners, eventId: EVENT }, ground, {
    personIds: FOUR.map((who) => P[who]),
    order: 'random',
    language: 'en',
    ...ask,
  });
  if (!('action' in built)) throw new Error(built.refusal);
  return JSON.parse(JSON.stringify(built.action)) as DrawDraft;
}
type Applied = { status: string; report: DraftReport };
const drawCall = (world: ReturnType<typeof applying>) =>
  world.db.rpc.mock.calls.filter(([name]) => name === 'draw_teams').map(([, args]) => args);
const membersOf = (args: unknown) =>
  (args as { p_teams: { members: { person_id: string }[] }[] }).p_teams.map(({ members }) =>
    members.map((member) => member.person_id),
  );

describe('the draft of a draw at random', () => {
  it('holds who is drawn in name order, and nothing that says who will be with whom', async () => {
    const draft = await draftIn({
      ...RATED,
      referees: ['nils'],
      people: { zoe: { global_person_id: null } },
    });
    expect(draft).toEqual({
      kind: 'draw_teams',
      tournamentId: TOURNAMENT_1,
      name: 'Team Open',
      order: 'random',
      language: 'en',
      ...{ size: 3, teams: 1, leftOut: 1, hasRules: false, byRating: null },
      people: [
        { personId: P.jeanLyon, name: 'Jean Martin', club: 'Lyon AMHE', referee: false },
        { personId: P.jeanParis, name: 'Jean Martin', club: 'Paris Escrime', referee: false },
        { personId: P.nils, name: 'Nils Faure', referee: true },
        { personId: P.zoe, name: 'Zoé Lambert', referee: null },
      ],
    });
    const asked = await draftIn(RATED, { personIds: [...FOUR].reverse().map((who) => P[who]) });
    expect(asked.people.map(({ personId }) => personId)).toEqual(
      draft.people.map(({ personId }) => personId),
    );
  });

  it('is dealt after the yes, in a new order, and the report has the teams and who stayed out', async () => {
    const world = applying(await draftIn({}), {}, 'team_draw');
    const { status, report } = (await world.apply()) as unknown as Applied;
    expect(status).toBe('applied');
    const [call, ...more] = drawCall(world);
    expect(more).toEqual([]);
    expect(call).toMatchObject({ p_teams: [{ name: 'Team 1', size: 3 }] });
    const [seated] = membersOf(call);
    const people = rostersOf(world.rows)['Team 1']!;
    expect(people).toHaveLength(3);
    expect(report).toMatchObject({ done: [], skipped: [], notSaved: [] });
    const { made, leftOut, ratingsNotRead } = report.teams!;
    expect(ratingsNotRead).toBe(false);
    expect(made).toMatchObject([
      { team: 'Team 1', seats: [{ seat: 1 }, { seat: 2 }, { seat: 3 }], rules: [] },
    ]);
    const all = [...made![0]!.seats.map(({ person }) => person), ...leftOut];
    const named = (await draftIn({})).people.map(({ personId: _, referee: __, ...one }) => one);
    expect(all).toHaveLength(4);
    expect(all).toEqual(expect.arrayContaining(named));
    expect(seated).toHaveLength(3);
  });
});

// The double ignores what a read asks for: a column left out would read as "nobody referees".
it('reads the referee list by the Event, and the team rules with the Tournament', async () => {
  const { db, owners, ground } = await teamGround({ referees: ['nils'] });
  const from = (db as unknown as Pick<ReturnType<typeof applying>['db']['service'], 'from'>).from;
  const ask = { personIds: FOUR.map((who) => P[who]), order: 'random', language: 'en' } as const;
  await drawTeamsAction({ db, owners, eventId: EVENT }, ground, ask);
  expect(new Set(selectsFor(from, 'event_referees'))).toEqual(new Set(['id, person_id']));
  expect(filtersFor(from, 'event_referees', 'in')[0]).toEqual(['event_id', [EVENT]]);
  expect(selectsFor(from, 'tournaments')[0]).toBe(
    'id, name, status, team_default_size, max_participants, seat_weapons, team_rules',
  );
});

describe('the draft of a draw by rating', () => {
  it('holds the teams, best first, and the yes deals them as shown', async () => {
    const draft = await draftIn(RATED, { order: 'byRating', language: 'fr' });
    const order = [P.zoe, P.jeanParis, P.nils, P.jeanLyon];
    expect(draft.byRating).toMatchObject({
      dealt: order,
      unrated: 1,
      teams: [[{ personId: P.zoe }, { personId: P.jeanParis }, { personId: P.nils }]],
      leftOut: [{ personId: P.jeanLyon, club: 'Lyon AMHE' }],
    });
    // No rating of anybody.
    expect(JSON.stringify(draft)).not.toMatch(/1[67]\d0|rating"/);
    const world = applying(draft, RATED, 'team_draw');
    await world.apply();
    const [call] = drawCall(world);
    expect(call).toMatchObject({ p_teams: [{ name: 'Équipe 1' }] });
    expect(membersOf(call)).toEqual([order.slice(0, 3)]);
  });

  it('a rating that changes the order: "ask again"', async () => {
    const draft = await draftIn(RATED, { order: 'byRating' });
    const world = applying(draft, { rated: { ...RATED.rated, nils: 1900 } }, 'team_draw');
    await expect(world.apply()).rejects.toMatchObject({ response: { code: 'event_changed' } });
    expect(drawCall(world)).toEqual([]);
  });
});

// The draft holds the people in name order. Sent to the owner as an order, that list would BE the teams, and
// anybody who reads the draft could work them out before the yes.
it.each<[DrawOrder, 'random' | 'order', Who[]]>([
  ['random', 'random', ['jeanLyon', 'jeanParis', 'nils', 'zoe']],
  ['byRating', 'order', ['zoe', 'jeanParis', 'nils', 'jeanLyon']],
])('the owner is asked to deal a draft %s as "%s"', async (order, mode, people) => {
  const draft = await draftIn(RATED, { order });
  const world = applying(draft, RATED, 'team_draw');
  const draw = vi.spyOn(world.owners.teamDraw, 'draw');
  await world.apply();
  const personIds = people.map((who) => P[who]);
  expect(draw.mock.calls).toEqual([[TOURNAMENT_1, { personIds, mode, locale: 'en' }, 'user-1']]);
  // By rating, the teams shown before the yes are the ones made.
  if (order === 'byRating') {
    const shown = draft.byRating!.teams.map((team) => team.map(({ personId }) => personId));
    expect(membersOf(drawCall(world)[0])).toEqual(shown);
  }
});

/** Paris B holds Nils since; and the rest of what moves between the words and the yes. */
const MOVED: [string, World][] = [
  ['somebody came onto a team', { paris: { seats: ['lea', 'nils'] } }],
  ['somebody came onto the referee list', { referees: ['zoe'] }],
  ['somebody was renamed', { people: { zoe: { family_name: 'Noir' } } }],
  ['the team size changed', { tournament: { team_default_size: 2 } }],
  ['team rules came', { tournament: { team_rules: [{ kind: 'club_same', min: 2 }] } }],
  ['the teams no longer fit', { tournament: { max_participants: 2 } }],
  ['the Pools were drawn', { drawn: true }],
];

describe('the Apply of a draw that no longer fits', () => {
  it.each(MOVED)('%s: "ask again", and nothing is drawn', async (_, now) => {
    const world = applying(await draftIn({}), now, 'team_draw');
    await expect(world.apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(world.db.writes).toEqual([]);
    expect(drawCall(world)).toEqual([]);
  });

  it('the Tournament is over: it says so', async () => {
    const world = applying(await draftIn({}), { tournament: { status: 'archived' } }, 'team_draw');
    await expect(world.apply()).rejects.toMatchObject({ response: TEAMS_OVER });
  });
});

/** Every row the Apply left: the draft's, and the audit log's. */
const kept = (world: ReturnType<typeof applying>) =>
  JSON.stringify(
    [DRAFTS, 'audit_log'].flatMap((table) => writesTo(world.db, table).map(({ row }) => row)),
  );
const ANYBODY = /Zoé|Lambert|Nils|Faure|Jean|Martin|Paris B|women/;

describe('what a draw leaves behind', () => {
  it('a team that breaks a rule is made: the report says it, the logs do not', async () => {
    const world: World = {
      tournament: { team_rules: [{ kind: 'women', min: 2 }] },
      people: Object.fromEntries(FOUR.map((who) => [who, { gender_category: 'man' }])),
    };
    const applied = applying(await draftIn(world), world, 'team_draw');
    const { report } = (await applied.apply()) as unknown as Applied;
    const [rule] = report.teams!.made![0]!.rules;
    // Ruling 1080.7: how many, and nobody by name.
    expect(rule).toMatchObject({
      kind: 'women',
      people: [],
      words: 'Women on the seats: 0; at least 2.',
    });
    expect(kept(applied)).toContain('event.ai_assistant_draft_applied');
    expect(kept(applied)).not.toMatch(ANYBODY);
  });

  it('teams that cannot be read back are drawn all the same, and the draft is applied', async () => {
    const world = applying(await draftIn({}), {}, 'team_draw');
    const { teams } = world.owners;
    const list = teams.list.bind(teams);
    vi.spyOn(teams, 'list').mockImplementation(async (...args) => {
      if (drawCall(world).length > 0) throw new Error('Zoé Lambert');
      return list(...args);
    });
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { status, report } = (await world.apply()) as unknown as Applied;
    expect(status).toBe('applied');
    expect(report.teams).toMatchObject({ made: null, leftOut: [expect.any(Object)] });
    expect(JSON.stringify(writesTo(world.db, DRAFTS).at(-1)!.row)).toContain('applied');
    // One line of the log, with no name: the error's own words may hold one.
    expect(warned.mock.calls).toEqual([
      ['The teams of a draw were made and not read back (Error)'],
    ]);
  });

  it('a draw the owner refuses after the yes: nothing drawn, nobody named', async () => {
    const world = applying(await draftIn({}), {}, 'team_draw');
    const params = { personName: 'Zoé Lambert', teamName: 'Paris B' };
    vi.spyOn(world.owners.teamDraw, 'draw').mockRejectedValue(
      new HttpException({ reason: 'team_member_elsewhere', message: 'x', params }, 409),
    );
    await expect(world.apply()).rejects.toMatchObject({
      response: { ...TEAMS_CHANGED_MEANWHILE, params: { reason: 'team_member_elsewhere' } },
    });
    expect(kept(world)).toContain(TEAMS_CHANGED_MEANWHILE.message);
    expect(kept(world)).not.toMatch(ANYBODY);
  });
});

describe('what the draft check refuses', () => {
  const faultsOf = async (over: (draft: DrawDraft) => SupabaseRow) => {
    const draft = await draftIn({});
    return DRAW_TEAMS.faults({ ...draft, ...over(draft) });
  };

  it('201 people, somebody twice, teams at random, and a stray field', async () => {
    const many = Array.from({ length: 201 }, (_, n) => ({
      personId: `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      referee: null,
    }));
    expect(await faultsOf(() => ({ people: many }))).toEqual([
      'At most 200 people in one Team draw',
    ]);
    expect(await faultsOf(({ people }) => ({ people: [...people, people[0]] }))).toEqual([
      'Somebody is in the draw twice',
    ]);
    const { byRating } = await draftIn(RATED, { order: 'byRating' });
    expect(await faultsOf(() => ({ byRating }))).toEqual([
      'Only a draw by rating holds its teams before the yes',
    ]);
    expect(await faultsOf(() => ({ seed: 7 }))).toEqual([
      'A Team draw draft holds something MyClash does not know',
    ]);
  });
});
