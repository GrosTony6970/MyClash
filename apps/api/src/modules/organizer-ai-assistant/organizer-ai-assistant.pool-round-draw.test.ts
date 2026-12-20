import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import type { CheckedEntrant, DrawCheck } from '../phases/pool-rounds/round-checks';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import {
  mockCheckDrawRound,
  mockDrawRound,
  resetHarness,
  service,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';
import { tournament, yesTo } from './organizer-ai-assistant.registrations.fixtures';
import {
  DRAFTS,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';

/**
 * `draw_pool_round` in the draft engine (slice S7, ruling 1062): Marie's draft draws round 2 of the
 * Longsword Open again, two Upper Fighters and a Lower one alone. The owner (`BoutWritesService`) is a
 * double: what its check answers is `draw-round.check.test.ts`'s. Each person here is made up.
 */
const eid = (n: number) => `e0000000-0000-4000-8000-00000000000${n}`;
const DRAWN_AT = '2026-12-19T13:00:00.123456+00:00';
const entrant = (n: number, name: string, club: string | null, nameShared = false) =>
  ({ entrantId: eid(n), name, club, nameShared }) satisfies CheckedEntrant;

const CHECK: DrawCheck = {
  kind: 'individual',
  upper: [
    entrant(1, 'Jean Martin', 'Lyon AMHE', true),
    entrant(2, 'Léa Roux', 'Lyon AMHE'),
    entrant(3, 'Jean Martin', null, true),
  ],
  lower: [entrant(4, 'Tom Berger', null)],
  pools: [{ number: 5, name: 'Gold', size: 3, tier: 'upper' }],
  prepared: true,
  drawnAt: DRAWN_AT,
  placedBoutsGone: 6,
  poolsGone: [{ name: 'Pool 6', tier: 'lower' }],
  dutiesGone: 2,
  newBoutsWithoutTime: 1,
  renumbers: false,
};
const ASK = {
  how: 'random',
  keepMetApart: true,
  keepClubsApart: false,
  tiePicks: [[], [eid(3)]],
  again: { drawnAt: DRAWN_AT },
};
const ACTION = {
  kind: 'draw_pool_round',
  tournamentId: TOURNAMENT_1,
  name: 'Longsword Open',
  round: 2,
  entrantKind: 'individual',
  ask: ASK,
  goOn: [
    { entrantId: eid(1), name: 'Jean Martin', club: 'Lyon AMHE' },
    { entrantId: eid(2), name: 'Léa Roux' },
    { entrantId: eid(3), name: 'Jean Martin', club: null },
  ],
  goOnLower: [{ entrantId: eid(4), name: 'Tom Berger' }],
  pools: CHECK.pools,
  prepared: true,
  drawnAt: DRAWN_AT,
  isPublic: true,
  placedBoutsGone: 6,
  poolsGone: CHECK.poolsGone,
  dutiesGone: 2,
  newBoutsWithoutTime: 1,
  renumbers: false,
};
/** The action as the database gives it back: the keys in another order, at every depth. */
const reordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(reordered);
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value).reverse();
  return Object.fromEntries(entries.map(([key, of]) => [key, reordered(of)]));
};

const PUBLIC = { status: 'published', event_kind: 'standard' };
const open = (over: SupabaseRow = {}) => tournament({ events: PUBLIC, ...over });
const world = (...rows: SupabaseRow[]): Record<string, TableSeed> => ({ tournaments: { rows } });
const yes = (action: object = ACTION, ...rows: SupabaseRow[]) =>
  yesTo(action, world(...(rows.length > 0 ? rows : [open()])), 'pool_round_draw');

const changed = { code: 'event_changed', message: EVENT_CHANGED };
const conflict = (code: string) =>
  new ConflictException({ code, message: `Phase ${TOURNAMENT_1}: ${code}, try again` });

beforeEach(() => {
  resetHarness();
  mockCheckDrawRound.mockReset().mockResolvedValue(CHECK);
  mockDrawRound.mockReset().mockResolvedValue({ phaseId: 'r2', round: 2, fighters: 4 });
});

describe('the save of a drawn pool round', () => {
  it('is ready, and words who goes on, a club only for a name another has', async () => {
    const db = seededWith(world(open()), []);
    const draft = await service().createDraftFromAction(EVENT, 'user-1', [{ ...ACTION }], {
      source: 'mcp',
    });
    expect(draft.status).toBe('ready');
    expect(draft.readable).toEqual([
      {
        kind: 'draw_pool_round',
        tournament: 'Longsword Open',
        round: 2,
        teams: false,
        goOn: [
          { name: 'Jean Martin', club: 'Lyon AMHE' },
          { name: 'Léa Roux' },
          { name: 'Jean Martin', club: null },
        ],
        goOnLower: [{ name: 'Tom Berger' }],
        how: 'random',
        keepMetApart: true,
        keepClubsApart: false,
        prepared: true,
        again: true,
        told: true,
        // Three bouts of three seats, one of them new.
        mayMoveReferees: true,
        pools: CHECK.pools,
        poolsGone: [{ name: 'Pool 6', tier: 'lower' }],
        placedBoutsGone: 6,
        dutiesGone: 2,
        newBoutsWithoutTime: 1,
        renumbers: false,
      },
    ]);
    expectNoRawIds(draft.readable);
    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({
      draft_type: 'pool_round_draw',
      tournament_id: TOURNAMENT_1,
      people_emails: null,
    });
    expect(writesTo(db, DRAFTS)[1]?.filters).toContainEqual({
      method: 'eq',
      args: ['tournament_id', TOURNAMENT_1],
    });
  });

  it('leaves out a name or a club that cannot be shown', async () => {
    seededWith(world(open()), []);
    const goOn = [
      { entrantId: eid(1), name: 'tom@example.org' },
      { entrantId: eid(2), name: 'Léa Roux', club: eid(9) },
    ];
    const { readable } = await service().createDraftFromAction(
      EVENT,
      'user-1',
      [{ ...ACTION, goOn }],
      { source: 'mcp' },
    );
    expect(readable[0]).toMatchObject({ goOn: [{}, { name: 'Léa Roux' }] });
    expectNoRawIds(readable);
    expect(JSON.stringify(readable)).not.toContain('@');
  });

  const of = (over: object) => ({ ...ACTION, ...over });
  it.each([
    [
      'a count of bouts to discard',
      of({ ask: { ...ASK, again: { drawnAt: DRAWN_AT, discardScoredResults: 3 } } }),
      'the ask',
    ],
    ['one beside the request', of({ discardScoredResults: 3 }), 'something MyClash does not know'],
    ['a way that is none', of({ ask: { ...ASK, how: 'by-name' } }), 'the ask'],
    ['a pick that is no id', of({ ask: { ...ASK, tiePicks: [['Léa Roux']] } }), 'the ask'],
    ['an entrant that is no id', of({ goOn: [{ entrantId: 'Léa', name: 'Léa' }] }), 'the goOn'],
    ['501 entrants', of({ goOnLower: Array(501).fill(ACTION.goOn[1]) }), 'the goOnLower'],
    ['no word on the public', of({ isPublic: undefined }), 'the isPublic'],
  ])('refuses %s: saved failed, and nothing it holds is quoted', async (_case, action, words) => {
    const errors = await savedErrors(action, world(open()));
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
    expect(errors.join()).not.toContain('Léa');
  });
});

describe('the Apply of a drawn pool round, before its claim', () => {
  it('runs when the owner answers the same, whatever the order of the stored keys', async () => {
    const { db, apply } = yes(reordered(ACTION) as object);
    await apply();
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([{ status: 'applied' }]);
    expect(mockDrawRound).toHaveBeenCalledExactlyOnceWith(TOURNAMENT_1, 2, ASK, 'user-1');
    expect(mockCheckDrawRound.mock.calls).toEqual(Array(2).fill([TOURNAMENT_1, 2, ASK, 'user-1']));
    expect(selectsFor(db.from, 'tournaments')).toEqual(
      Array(2).fill('id, name, status, entrant_kind, events(status, event_kind)'),
    );
    expect(filtersFor(db.from, 'tournaments', 'eq').slice(0, 2)).toEqual([
      ['id', TOURNAMENT_1],
      ['event_id', EVENT],
    ]);
  });

  it.each<[string, SupabaseRow[]]>([
    ['is gone', [open({ id: 't-other' })]],
    ['is another Event’s', [open({ event_id: 'event-2' })]],
    ['is renamed', [open({ name: 'Sabre Open' })]],
    ['is over', [open({ status: 'completed' })]],
  ])('refuses when the Tournament %s, and never asks the owner', async (_what, rows) => {
    const { db, apply } = yes(ACTION, ...rows);
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(mockCheckDrawRound).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  // The words said that nobody gets a message.
  it('refuses when the Tournament was published, or hidden, since', async () => {
    const hidden = { ...ACTION, isPublic: false };
    await expect(yes(hidden).apply()).rejects.toMatchObject({ response: changed });
    const draft = open({ status: 'draft' });
    await expect(yes(ACTION, draft).apply()).rejects.toMatchObject({ response: changed });
    const test = open({ events: { ...PUBLIC, event_kind: 'test' } });
    await expect(yes(ACTION, test).apply()).rejects.toMatchObject({ response: changed });
    expect(mockDrawRound).not.toHaveBeenCalled();
  });

  const upper = (over: Partial<CheckedEntrant>) => ({
    upper: [{ ...CHECK.upper[0]!, ...over }, ...CHECK.upper.slice(1)],
  });
  it.each<[string, Partial<DrawCheck>]>([
    ['the kind of its entrants', { kind: 'team' }],
    ['somebody else goes on', upper({ entrantId: eid(8) })],
    ['somebody renamed', upper({ name: 'Jeanne Martin' })],
    ['somebody in another club', upper({ club: 'Salle Test' })],
    ['a name nobody else has any more', upper({ nameShared: false })],
    ['the order', { upper: [...CHECK.upper].reverse() }],
    [
      'somebody more in the Lower level',
      { lower: [...CHECK.lower, entrant(5, 'Ana Costa', null)] },
    ],
    ['a Pool’s seats', { pools: [{ ...CHECK.pools[0]!, size: 4 }] }],
    ['it is not prepared any more', { prepared: false }],
    ['when it was drawn', { drawnAt: '2026-12-19T13:00:00.123457+00:00' }],
    ['the bouts that go', { placedBoutsGone: 7 }],
    ['the Pools that go', { poolsGone: [] }],
    ['a referee put on a Pool that goes', { dutiesGone: 3 }],
    ['the new bouts', { newBoutsWithoutTime: 2 }],
    ['the round after it', { renumbers: true }],
  ])('refuses when the answer changed: %s', async (_what, over) => {
    mockCheckDrawRound.mockResolvedValue({ ...CHECK, ...over });
    const { db, apply } = yes();
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(db.writes).toEqual([]);
    expect(mockDrawRound).not.toHaveBeenCalled();
  });

  it.each([
    ['round_not_over', 'The pool round before is not over any more'],
    ['round_already_drawn', 'This pool round was drawn since this draft was shown.'],
    ['later_round_drawn', 'A later pool round is drawn, so this one can no longer change.'],
    [
      'scored_bouts_would_be_discarded',
      'A bout of this pool round has started, ended or been forfeited, and a draft never draws over it.',
    ],
  ])('refuses with %s in our words, with no id', async (code, words) => {
    mockCheckDrawRound.mockRejectedValue(conflict(code));
    const { db, apply } = yes();
    const refused = (await apply().catch((e: unknown) => e)) as ConflictException;
    const body = refused.getResponse() as { code: string; message: string };
    expect(body.code).toBe(code);
    expect(body.message).toContain(words);
    expectNoRawIds(body);
    expect(db.writes).toEqual([]);
  });

  it.each(['tie_at_cut', 'tie_pick_stale', 'round_not_drawn', 'draw_leaves_no_pool'])(
    '%s of the owner’s check is "changed": the ground moved',
    async (code) => {
      mockCheckDrawRound.mockRejectedValue(conflict(code));
      await expect(yes().apply()).rejects.toMatchObject({ response: changed });
    },
  );
});

describe('the Apply of a drawn pool round, at its write', () => {
  // Apply checks the stored action's shape again. That none is ever sent: `pool-round-action.test.ts`.
  it('refuses a stored count of bouts to discard, and asks the owner nothing', async () => {
    const again = { drawnAt: DRAWN_AT, discardScoredResults: 3 };
    const { db, apply } = yes({ ...ACTION, ask: { ...ASK, again } });
    await expect(apply()).rejects.toMatchObject({ status: 400 });
    expect(mockCheckDrawRound).not.toHaveBeenCalled();
    expect(mockDrawRound).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it('the results moved between the two checks: "changed", and nothing is drawn', async () => {
    mockCheckDrawRound.mockResolvedValueOnce(CHECK).mockRejectedValue(conflict('tie_at_cut'));
    const { apply } = yes();
    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(mockDrawRound).not.toHaveBeenCalled();
  });

  // The draw prepares the round before it refuses: "nothing was changed" would be a lie.
  it.each([
    ['round_not_over', conflict('round_not_over')],
    ['round_already_drawn', conflict('round_already_drawn')],
    ['later_round_drawn', conflict('later_round_drawn')],
    ['scored_bouts_would_be_discarded', conflict('scored_bouts_would_be_discarded')],
    ['round_changed_meanwhile', conflict('round_changed_meanwhile')],
    ['round_changed_meanwhile', conflict('tie_at_cut')],
    ['round_changed_meanwhile', conflict('round_already_prepared')],
    ['round_changed_meanwhile', new NotFoundException(`Phase ${TOURNAMENT_1} not found`)],
  ])('a refusal of the owner’s draw is %s in our words', async (code, cause) => {
    mockDrawRound.mockRejectedValue(cause);
    const { db, apply } = yes();
    const refused = (await apply().catch((e: unknown) => e)) as ConflictException;
    const body = refused.getResponse() as { code: string; message: string };
    expect(body.code).toBe(code);
    expectNoRawIds(body);
    expect(body.message).not.toMatch(/nothing was changed|try again/i);
    expect(writesTo(db, DRAFTS)[1]?.row).toMatchObject({ status: 'failed' });
  });
});

describe('an edit of a drawn pool round', () => {
  it('is refused: it holds names, and who goes on is the results’', async () => {
    const { db } = yes();
    await expect(
      service().updateDraft(EVENT, 'draft-1', 'user-1', { proposedActions: [ACTION] }),
    ).rejects.toMatchObject({ status: 400 });
    expect(db.writes).toEqual([]);
  });
});
