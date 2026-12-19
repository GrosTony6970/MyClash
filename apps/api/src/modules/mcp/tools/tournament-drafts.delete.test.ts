import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import { TOURNAMENT_DELETE_REFUSALS } from '../../organizer-ai-assistant/tournament-delete-action';
import { TOURNAMENT_NOW_SELECT } from '../../organizer-ai-assistant/tournament-status-action';
import { draftTournamentDelete } from './tournament-drafts';
import {
  assertOrgRole,
  bout,
  caller,
  CONFIRMED,
  createDraftFromAction,
  DECOY_PHASES,
  DRAFT,
  EVENT,
  forbidden,
  harness,
  id,
  M04,
  M05,
  PHASE,
  registrationsOf,
  resetWorld,
  savedDraft,
  sealedIn,
  SHOWN,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';

/**
 * `draft_tournament_delete` (slice S5; rulings 1049, 1050, 1059.6; review M3). Marie tells Claude
 * "delete the Longsword Open". The tool saves ONE draft that holds what goes with it, as counted
 * now, and answers it in words with a confirmation. One the Delete button refuses (started, ended,
 * archived, or a bout started) is refused here in words, before any draft.
 */

const DELETE_WORDS = [
  {
    kind: 'delete_tournament',
    tournament: 'Longsword Open',
    registrations: 4,
    teams: 2,
    bouts: 2,
  },
];

function run(tournament = 'longsword-open') {
  const h = harness();
  return {
    h,
    result: draftTournamentDelete({ event: 'fal-2026', tournament }, caller, h.deps),
  };
}

/** The Longsword Open's two bouts in its Pools, in `status`; another Tournament's fought one. */
const boutsIn = (status = 'scheduled') => [
  bout({ id: M04, status: 'scheduled' }),
  bout({ id: M05, status }),
  bout({ id: id(52), phase_id: id(20), status: 'completed' }),
];

beforeEach(() => {
  resetWorld();
  // Its Pools phase beside the decoys (another Tournament's Pools, and its own empty bracket).
  world.phases = [{ id: PHASE, tournament_id: TOURNAMENT, type: 'pool' }];
  world.matches = boutsIn();
  // 3 registered and 1 on the waiting list; another Tournament's registration.
  world.registrations = [
    ...registrationsOf(3),
    { id: id(110), tournament_id: TOURNAMENT, status: 'waitlist' },
    { id: id(111), tournament_id: id(21), status: 'registered' },
  ];
  world.teams = [
    { id: id(120), tournament_id: TOURNAMENT },
    { id: id(121), tournament_id: TOURNAMENT },
    { id: id(122), tournament_id: id(21) },
  ];
  createDraftFromAction.mockResolvedValue(
    savedDraft({ draftType: 'tournament_delete', readable: DELETE_WORDS }),
  );
});

describe('draft_tournament_delete saves one draft', () => {
  it('holds what goes with the Tournament, as counted now, with its confirmation', async () => {
    const { h, result } = run();
    const answer = await result;

    expect(createDraftFromAction).toHaveBeenCalledWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'delete_tournament',
          tournamentId: TOURNAMENT,
          name: 'Longsword Open',
          registrations: 4,
          teams: 2,
          bouts: 2,
        },
      ],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({ draft: DELETE_WORDS, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(sealedIn(answer)).toMatchObject({ draftId: DRAFT, eventId: EVENT, updatedAt: SHOWN });
    // The Tournament as it is now, this Event's only, by its id.
    expect(selectsFor(h.supabase.from, 'tournaments')).toContain(TOURNAMENT_NOW_SELECT);
    expect(filtersFor(h.supabase.from, 'tournaments', 'eq')).toEqual(
      expect.arrayContaining([
        ['id', TOURNAMENT],
        ['event_id', EVENT],
      ]),
    );
    // Its two phases, its own Pools and bracket: the rule asks a bout past `scheduled` in them,
    // the reach counts every bout in them.
    const phases = [DECOY_PHASES[1]!['id'], PHASE];
    expect(filtersFor(h.supabase.from, 'matches', 'in')).toEqual([
      ['phase_id', phases],
      ['phase_id', phases],
    ]);
    expect(filtersFor(h.supabase.from, 'matches', 'neq')).toEqual([['status', 'scheduled']]);
  });

  it('holds 0 for what the Tournament does not have', async () => {
    Object.assign(world, { phases: [], registrations: [], teams: [] });
    await run().result;
    expect(createDraftFromAction.mock.calls[0]?.[2]?.[0]).toMatchObject({
      registrations: 0,
      teams: 0,
      bouts: 0,
    });
  });
});

describe('draft_tournament_delete refuses, before any draft', () => {
  it.each(['running', 'completed', 'archived'])(
    'a Tournament that is %s, in the words Apply would use',
    async (status) => {
      world.tournamentStatus = status;
      const { h, result } = run();
      expect(await result).toEqual({
        refusal: TOURNAMENT_DELETE_REFUSALS.tournament_started.message,
      });
      expect(queriedTables(h.supabase.from)).not.toContain('registrations');
      expect(createDraftFromAction).not.toHaveBeenCalled();
    },
  );

  it.each(['completed', 'voided', 'in_progress'])(
    'a Tournament with a bout %s, in the words Apply would use',
    async (status) => {
      world.matches = boutsIn(status);
      expect(await run().result).toEqual({
        refusal:
          'A bout of this Tournament has started: it cannot be deleted, because its results ' +
          'would go with it.',
      });
      expect(createDraftFromAction).not.toHaveBeenCalled();
    },
  );

  it('a Tournament of another Event, as unknown', async () => {
    expect(await run('sabre-open').result).toEqual({
      refusal: 'No Tournament "sabre-open" at FAL 2026 that you can see.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a person below admin, before the Tournament is read', async () => {
    assertOrgRole.mockRejectedValue(forbidden());
    const { h, result } = run();
    expect(await result).toEqual({
      refusal: "Only the organisation's admins can make drafts at FAL 2026.",
    });
    expect(queriedTables(h.supabase.from)).not.toContain('tournaments');
  });

  it('while MyClash is read-only, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run();
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
  });
});
