import { BadRequestException, ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, selectsFor } from '../../../common/testing/supabase-chain';
import { TOURNAMENT_SETTINGS_SELECT } from '../../organizer-ai-assistant/tournament-settings-action';
import {
  caller,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  harness,
  ORG,
  registrationsOf,
  resetWorld,
  savedDraft,
  TOURNAMENT,
  updateTournament,
  usableRulesetVersion,
  world,
  id,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import {
  draftTournamentSettings,
  type DraftTournamentSettingsArgs,
} from './tournament-settings-draft';

/**
 * `draft_tournament_settings` (slice S5; rulings 1049, 1050, 1059.4, 1059.5; review M1, M2, M3).
 * Marie tells Claude "rename the Longsword Open, raise its cap to 64". The tool saves ONE draft of
 * each setting that changes, with its value now and the words of what follows, after asking what
 * MyClash refuses of its owners with no write.
 */

const WORDS = [{ kind: 'update_tournament', tournament: 'Longsword Open', changes: [] }];

function run(over: Partial<DraftTournamentSettingsArgs>) {
  const h = harness();
  const args = { event: 'fal-2026', tournament: 'longsword-open', ...over };
  return { h, result: draftTournamentSettings(args, caller, h.deps) };
}

/** The one action `createDraftFromAction` was given. */
const savedAction = () => createDraftFromAction.mock.calls[0]?.[2]?.[0] as Record<string, unknown>;

/** Pools, then single elimination, as a whole format. */
const POOLS_SINGLE = {
  start: 'pools' as const,
  poolRounds: 1 as const,
  cuts: [],
  ranking: 'last-round' as const,
  ending: 'single_elim' as const,
  poolSize: null,
  bracketSize: null,
};

beforeEach(() => {
  resetWorld();
  world.decoys = [];
  world.tournamentColumns = { max_participants: 48, ruleset_code: 'TF_v1', ruleset_version: '1' };
  createDraftFromAction.mockResolvedValue(
    savedDraft({ draftType: 'tournament_settings', readable: WORDS }),
  );
});

describe('draft_tournament_settings saves one draft', () => {
  it('of each setting that changes, with its value now, once the save says it would run', async () => {
    const { h, result } = run({ name: 'Longsword Open Feder', maxEntrants: 64, color: null });
    const answer = await result;

    expect(createDraftFromAction).toHaveBeenCalledWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'update_tournament',
          tournamentId: TOURNAMENT,
          name: 'Longsword Open',
          changes: { name: 'Longsword Open Feder', maxParticipants: 64 },
          before: { name: 'Longsword Open', maxParticipants: 48 },
          clears: [],
          rulesReset: false,
          mayEnd: false,
        },
      ],
      expect.objectContaining({ source: 'mcp' }),
    );
    expect(updateTournament).toHaveBeenCalledWith(
      TOURNAMENT,
      { name: 'Longsword Open Feder', maxParticipants: 64 },
      caller.userId,
      { checkOnly: true },
    );
    expect(answer).toEqual({ draft: WORDS, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    // The Tournament as it is now, this Event's only, by its id.
    expect(selectsFor(h.supabase.from, 'tournaments')).toContain(TOURNAMENT_SETTINGS_SELECT);
    expect(filtersFor(h.supabase.from, 'tournaments', 'eq')).toEqual(
      expect.arrayContaining([
        ['id', TOURNAMENT],
        ['event_id', EVENT],
      ]),
    );
  });

  it('asks the save in the shape Apply sends: the changes as its schema parses them', async () => {
    const cut = { goOn: 8, by: 'overall' as const };
    const twoRounds = { ...POOLS_SINGLE, poolRounds: 2 as const, cuts: [cut] };
    await run({ format: twoRounds as never }).result;
    const parsed = { format: { ...twoRounds, cuts: [{ ...cut, tiers: null }] } };
    expect(updateTournament).toHaveBeenCalledWith(TOURNAMENT, parsed, caller.userId, {
      checkOnly: true,
    });
  });

  it('says what a change of kind clears that the Tournament holds', async () => {
    world.tournamentColumns = { max_waitlist: 10 };
    await run({ kind: 'team', teamSize: 3 }).result;
    expect(savedAction()).toMatchObject({
      changes: { entrantKind: 'team', teamDefaultSize: 3 },
      clears: ['waitlist'],
    });

    createDraftFromAction.mockClear();
    world.entrantKind = 'team';
    world.tournamentColumns = { team_default_size: 3, blind_line_up: true, armoury: null };
    await run({ kind: 'individual' }).result;
    expect(savedAction()).toMatchObject({ clears: ['teamSize', 'lineUp'] });
  });

  it('says the match rules go back to the new ruleset’s on another code, not on a built-in’s version', async () => {
    usableRulesetVersion.mockResolvedValue('1.0.0');
    await run({ ruleset: 'custom_fal-1' }).result;
    expect(usableRulesetVersion).toHaveBeenCalledWith(
      'custom_fal-1',
      undefined,
      { organization_id: ORG },
      caller.userId,
    );
    expect(savedAction()).toMatchObject({
      changes: { rulesetCode: 'custom_fal-1' },
      rulesReset: true,
    });

    // TF_v1 1.1.0 back to 1.0.0: a registered built-in version, not the latest, keeps them.
    createDraftFromAction.mockClear();
    world.tournamentColumns = { ruleset_code: 'TF_v1', ruleset_version: '1.1.0' };
    await run({ rulesetVersion: '1.0' }).result;
    expect(savedAction()).toMatchObject({
      changes: { rulesetVersion: '1.0.0' },
      rulesReset: false,
    });

    // A club ruleset's other version is its content: the rules go back to it.
    createDraftFromAction.mockClear();
    usableRulesetVersion.mockResolvedValue('2.0.0');
    world.tournamentColumns = { ruleset_code: 'custom_fal-1', ruleset_version: '1.0.0' };
    await run({ rulesetVersion: '2' }).result;
    expect(savedAction()).toMatchObject({
      changes: { rulesetVersion: '2.0.0' },
      rulesReset: true,
    });
  });

  it('says a format that drops its bracket while its last pool round exists may end it', async () => {
    world.phases = [{ id: id(30), tournament_id: TOURNAMENT, type: 'pool', round: 1 }];
    await run({ format: 'pools-only' }).result;
    expect(savedAction()).toMatchObject({
      changes: { format: { ...POOLS_SINGLE, ending: 'none' } },
      before: { format: null },
      mayEnd: true,
    });
  });
});

describe('draft_tournament_settings refuses, before any draft', () => {
  it('settings that are already as asked', async () => {
    expect(await run({ maxEntrants: 48, format: POOLS_SINGLE }).result).toEqual({
      refusal: 'Nothing changes: the Tournament already has these settings.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a ruleset move once the Tournament started, before the save’s 403 (M3)', async () => {
    world.tournamentStatus = 'running';
    expect(await run({ ruleset: 'custom_fal-1' }).result).toEqual({
      refusal:
        'MyClash cannot make this change: This Tournament has started, so its ruleset moves ' +
        'only through the audited re-pin in MyClash.',
    });
    expect(updateTournament).not.toHaveBeenCalled();
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it.each([
    ['an entrant', () => (world.registrations = registrationsOf(1)), 'already has entrants'],
    [
      'Pools',
      () => (world.phases = [{ id: id(30), tournament_id: TOURNAMENT, type: 'pool', round: 1 }]),
      'Delete the Pools and the bracket first',
    ],
  ])('a change of kind once it has %s, as its trigger would', async (_case, arrange, words) => {
    arrange();
    const answer = (await run({ kind: 'team' }).result) as { refusal: string };
    expect(answer.refusal).toContain(words);
    expect(updateTournament).not.toHaveBeenCalled();
  });

  it('a switch to team while a League link is asked or approved, as its trigger would (M2)', async () => {
    world.leagueLinks = [
      { id: id(60), tournament_id: id(21), status: 'approved' },
      { id: id(61), tournament_id: TOURNAMENT, status: 'rejected' },
    ];
    await run({ kind: 'team' }).result;
    expect(createDraftFromAction).toHaveBeenCalledTimes(1);

    createDraftFromAction.mockClear();
    updateTournament.mockClear();
    world.leagueLinks.push({ id: id(62), tournament_id: TOURNAMENT, status: 'requested' });
    const { h, result } = run({ kind: 'team' });
    expect(await result).toEqual({
      refusal:
        'MyClash cannot make this change: Remove the League link first: League points belong to persons.',
    });
    expect(updateTournament).not.toHaveBeenCalled();
    expect(createDraftFromAction).not.toHaveBeenCalled();
    // The trigger's own rule: this Tournament's links, requested or approved.
    expect(selectsFor(h.supabase.from, 'league_tournament_links')).toEqual(['id']);
    expect(filtersFor(h.supabase.from, 'league_tournament_links', 'eq')).toEqual([
      ['tournament_id', TOURNAMENT],
    ]);
    expect(filtersFor(h.supabase.from, 'league_tournament_links', 'in')).toEqual([
      ['status', ['requested', 'approved']],
    ]);
  });

  it('a format of fewer pool rounds than exist, as its trigger would', async () => {
    world.formatJson = {
      ...POOLS_SINGLE,
      poolRounds: 2,
      cuts: [{ goOn: 8, by: 'overall', tiers: null }],
    };
    world.phases = [1, 2].map((round) => ({
      id: id(30 + round),
      tournament_id: TOURNAMENT,
      type: 'pool',
      round,
    }));
    const answer = (await run({ format: 'pools-single' }).result) as { refusal: string };
    expect(answer.refusal).toContain('Delete the later pool rounds first');
    expect(updateTournament).not.toHaveBeenCalled();
  });

  it('what the save refuses, in its own words only (M1)', async () => {
    updateTournament.mockRejectedValue(
      new ConflictException({
        code: 'format_round_drawn',
        round: 1,
        message: 'Round 2 is drawn already, so who goes on after round 1 cannot change.',
      }),
    );
    expect(await run({ maxEntrants: 64 }).result).toEqual({
      refusal:
        'MyClash cannot make this change: Round 2 is drawn already, so who goes on after round 1 cannot change.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a format a save refuses, in its rules’ words', async () => {
    expect(await run({ format: { ...POOLS_SINGLE, poolSize: 20 } }).result).toEqual({
      refusal: 'MyClash cannot run this format: A Pool size is 3 to 12.',
    });
  });

  it('a ruleset version the organisation cannot use', async () => {
    usableRulesetVersion.mockRejectedValue(new BadRequestException('does not exist'));
    expect(await run({ rulesetVersion: '9' }).result).toEqual({
      refusal: 'MyClash has no ruleset "TF_v1" version 9 that FAL 2026 can use.',
    });
  });

  it('a Tournament the Event does not have', async () => {
    expect(await run({ tournament: 'sabre-open', maxEntrants: 64 }).result).toMatchObject({
      refusal: expect.stringContaining('sabre-open'),
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });
});
