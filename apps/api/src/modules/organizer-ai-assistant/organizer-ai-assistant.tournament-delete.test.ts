import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { tournamentDeleteForbidden } from '../events/tournament-delete-rules';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import {
  mockDeleteTournament,
  resetHarness,
  service,
  TOURNAMENT_1,
  TOURNAMENT_9,
} from './organizer-ai-assistant.harness';
import {
  DRAFTS,
  draftRow,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';
import { deleteTournamentAction, TOURNAMENT_DELETE_REFUSALS } from './tournament-delete-action';
import { TOURNAMENT_NOW_SELECT } from './tournament-status-action';

/**
 * `delete_tournament` in the draft engine (slice S5; rulings 1049, 1050, 1059.6; review M3). Marie
 * tells Claude "delete the Sabre Open". The draft stores what goes with it as counted then: its
 * registrations (the waiting list and the withdrawn too), its teams and its bouts. Apply deletes
 * it through the Tournament's own Delete only while the Tournament and the counts are as shown,
 * and never one the Delete button refuses: those refuse as 409s of ours, never as "only admins".
 */

const POOLS = 'phase-pools';
const BRACKET = 'phase-bracket';

/** The Lyon Open's Sabre Open as a read finds it, and another Event's Tournament. */
const sabre = (over: SupabaseRow = {}): SupabaseRow => ({
  id: TOURNAMENT_1,
  event_id: EVENT,
  name: 'Sabre Open',
  status: 'published',
  ...over,
});
const TOURNAMENTS: SupabaseRow[] = [
  sabre(),
  sabre({ id: TOURNAMENT_9, event_id: 'event-2', name: 'Elsewhere' }),
];

const bout = (phase: string, status = 'scheduled'): SupabaseRow => ({
  id: `bout-${Math.random()}`,
  phase_id: phase,
  status,
});

/** What goes with the Sabre Open: 3 registrations, 2 teams, 3 bouts. Another's count for nothing. */
const WORLD: Record<string, TableSeed> = {
  tournaments: { rows: TOURNAMENTS },
  phases: {
    rows: [
      { id: POOLS, tournament_id: TOURNAMENT_1 },
      { id: BRACKET, tournament_id: TOURNAMENT_1 },
      { id: 'phase-other', tournament_id: TOURNAMENT_9 },
    ],
  },
  matches: {
    rows: [bout(POOLS), bout(POOLS), bout(BRACKET), bout('phase-other', 'completed')],
  },
  registrations: {
    rows: ['registered', 'waitlist', 'withdrawn', 'registered'].map((status, i) => ({
      id: `reg-${i}`,
      tournament_id: i === 3 ? TOURNAMENT_9 : TOURNAMENT_1,
      status,
    })),
  },
  teams: {
    rows: [
      { id: 'team-1', tournament_id: TOURNAMENT_1 },
      { id: 'team-2', tournament_id: TOURNAMENT_1 },
      { id: 'team-3', tournament_id: TOURNAMENT_9 },
    ],
  },
};

/** Its delete, drafted with those counts. */
const DELETE = deleteTournamentAction(
  { id: TOURNAMENT_1, name: 'Sabre Open', status: 'published' },
  { registrations: 3, teams: 2, bouts: 3 },
);

const world = (drafts: SupabaseRow[], over: Record<string, TableSeed> = {}) =>
  seededWith({ ...WORLD, ...over }, drafts);

const applyIt = () => service().applyDraft(EVENT, 'draft-1', 'user-1');

beforeEach(() => {
  resetHarness();
  mockDeleteTournament.mockResolvedValue({ id: TOURNAMENT_1 });
});

describe('the save of a Tournament delete draft', () => {
  it('saves a draft from Claude, ready, on its Tournament, and words it by what it stored', async () => {
    const db = world([]);

    const draft = await service().createDraftFromAction(EVENT, 'user-1', [DELETE], {
      source: 'mcp',
    });

    expect(draft.status).toBe('ready');
    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({
      draft_type: 'tournament_delete',
      tournament_id: TOURNAMENT_1,
      proposed_actions_json: [
        {
          kind: 'delete_tournament',
          tournamentId: TOURNAMENT_1,
          name: 'Sabre Open',
          registrations: 3,
          teams: 2,
          bouts: 3,
        },
      ],
    });
    expect(draft.readable).toEqual([
      { kind: 'delete_tournament', tournament: 'Sabre Open', registrations: 3, teams: 2, bouts: 3 },
    ]);
    expectNoRawIds(draft.readable);
  });

  it.each([
    ['no name it had', { ...DELETE, name: '' }, 'must hold the name the Tournament had'],
    [
      'no count of its bouts',
      { ...DELETE, bouts: undefined },
      'its registrations, teams and bouts',
    ],
    ['a count below 0', { ...DELETE, teams: -1 }, 'its registrations, teams and bouts'],
    ['a count that is no whole number', { ...DELETE, registrations: 1.5 }, 'teams and bouts'],
  ])('saves a draft of %s as failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(action, WORLD);
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
  });
});

describe('the Apply of a Tournament delete draft', () => {
  it('deletes it through its own Delete, once the Tournament and its counts are read twice', async () => {
    const db = world([draftRow('tournament_delete', [DELETE])]);

    await applyIt();

    expect(mockDeleteTournament).toHaveBeenCalledTimes(1);
    expect(mockDeleteTournament).toHaveBeenCalledWith(TOURNAMENT_1, 'user-1');
    // Before the claim and again at the write: this Event's Tournament only, by its id.
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      TOURNAMENT_NOW_SELECT,
      TOURNAMENT_NOW_SELECT,
    ]);
    expect(filtersFor(db.from, 'tournaments', 'eq')).toEqual([
      ['id', TOURNAMENT_1],
      ['event_id', EVENT],
      ['id', TOURNAMENT_1],
      ['event_id', EVENT],
    ]);
    // Each check: the Delete button's rule (its phases, a bout past `scheduled`), then the reach.
    const check = {
      phasesIn: [['tournament_id', [TOURNAMENT_1]]],
      phasesEq: [['tournament_id', TOURNAMENT_1]],
      matchesIn: [
        ['phase_id', [POOLS, BRACKET]],
        ['phase_id', [POOLS, BRACKET]],
      ],
    };
    expect(selectsFor(db.from, 'phases')).toEqual(['id', 'id', 'id', 'id']);
    expect(filtersFor(db.from, 'phases', 'in')).toEqual([...check.phasesIn, ...check.phasesIn]);
    expect(filtersFor(db.from, 'phases', 'eq')).toEqual([...check.phasesEq, ...check.phasesEq]);
    expect(filtersFor(db.from, 'matches', 'in')).toEqual([...check.matchesIn, ...check.matchesIn]);
    expect(filtersFor(db.from, 'matches', 'neq')).toEqual([
      ['status', 'scheduled'],
      ['status', 'scheduled'],
    ]);
    for (const table of ['registrations', 'teams']) {
      expect(selectsFor(db.from, table)).toEqual(['id', 'id']);
      expect(filtersFor(db.from, table, 'in')).toEqual([
        ['tournament_id', [TOURNAMENT_1]],
        ['tournament_id', [TOURNAMENT_1]],
      ]);
    }
  });

  it.each([
    ['renamed since it was shown', { tournaments: { rows: [sabre({ name: 'Sabre Feder' })] } }],
    ['gone, or another Event’s', { tournaments: { rows: [sabre({ event_id: 'event-2' })] } }],
    [
      'with a registration landed since',
      {
        registrations: {
          rows: [1, 2, 3, 4].map((i) => ({ id: `reg-${i}`, tournament_id: TOURNAMENT_1 })),
        },
      },
    ],
    [
      'with a team gone since',
      { teams: { rows: [{ id: 'team-1', tournament_id: TOURNAMENT_1 }] } },
    ],
    ['with a bout made since', { matches: { rows: [1, 2, 3, 4].map(() => bout(POOLS)) } }],
  ])('refuses before the claim a Tournament %s: the draft stays open', async (_case, over) => {
    const db = world([draftRow('tournament_delete', [DELETE])], over);

    await expect(applyIt()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(db.writes).toEqual([]);
    expect(mockDeleteTournament).not.toHaveBeenCalled();
  });

  it.each([
    ['running', 'tournament_started'],
    ['completed', 'tournament_started'],
    ['archived', 'tournament_started'],
  ] as const)(
    'refuses before the claim a Tournament %s since, as our 409 %s, never the owner’s 403',
    async (status, code) => {
      const db = world([draftRow('tournament_delete', [DELETE])], {
        tournaments: { rows: [sabre({ status })] },
      });

      const refused = await applyIt().catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(ConflictException);
      expect((refused as ConflictException).getResponse()).toEqual(
        TOURNAMENT_DELETE_REFUSALS[code],
      );
      expect(db.writes).toEqual([]);
      expect(mockDeleteTournament).not.toHaveBeenCalled();
    },
  );

  it.each(['completed', 'voided', 'in_progress'])(
    'refuses before the claim a Tournament with a bout %s, as our 409 tournament_has_results',
    async (status) => {
      const matches = { rows: [bout(POOLS), bout(POOLS), bout(BRACKET, status)] };
      const db = world([draftRow('tournament_delete', [DELETE])], { matches });

      const refused = await applyIt().catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(ConflictException);
      expect((refused as ConflictException).getResponse()).toEqual({
        code: 'tournament_has_results',
        message:
          'A bout of this Tournament has started: it cannot be deleted, because its results ' +
          'would go with it.',
      });
      expect(db.writes).toEqual([]);
    },
  );

  it('refuses at the write a Tournament that started after the first check: the draft closes', async () => {
    const tournaments: TableSeed = [
      { data: sabre(), error: null },
      { data: sabre({ status: 'running' }), error: null },
    ];
    const db = world([draftRow('tournament_delete', [DELETE])], { tournaments });

    await expect(applyIt()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(mockDeleteTournament).not.toHaveBeenCalled();
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'applied' }),
      expect.objectContaining({ status: 'failed' }),
    ]);
  });

  it.each(['tournament_started', 'tournament_has_results'] as const)(
    'says the owner’s 403 of %s after the claim as our 409, never "only admins"',
    async (rule) => {
      mockDeleteTournament.mockRejectedValue(tournamentDeleteForbidden(rule));
      const db = world([draftRow('tournament_delete', [DELETE])]);

      const refused = await applyIt().catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(ConflictException);
      expect((refused as ConflictException).getResponse()).toEqual(
        TOURNAMENT_DELETE_REFUSALS[rule],
      );
      expect(writesTo(db, DRAFTS).at(-1)?.row).toMatchObject({ status: 'failed' });
    },
  );

  it('leaves the admin bar’s 403 as it is', async () => {
    const bar = new ForbiddenException('Requires admin role or higher');
    mockDeleteTournament.mockRejectedValue(bar);
    world([draftRow('tournament_delete', [DELETE])]);

    await expect(applyIt()).rejects.toBe(bar);
  });

  it('says the owner’s 404 in Apply’s words, with no id', async () => {
    mockDeleteTournament.mockRejectedValue(
      new NotFoundException(`Tournament ${TOURNAMENT_1} not found`),
    );
    const db = world([draftRow('tournament_delete', [DELETE])]);

    const refused = await applyIt().catch((e: unknown) => e);
    expect(refused).toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expectNoRawIds((refused as { getResponse(): unknown }).getResponse());
    const failed = writesTo(db, DRAFTS).at(-1)?.row as { status: string; error: string };
    expect(failed.status).toBe('failed');
    expectNoRawIds(failed.error);
  });
});
