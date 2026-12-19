import { BadRequestException, ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { EVENT_CHANGED } from './event-actions';
import {
  mockUpdateTournament,
  resetHarness,
  service,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';
import {
  DRAFTS,
  draftRow,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';
import { TOURNAMENT_SETTINGS_SELECT, tournamentSettingsAction } from './tournament-settings-action';
import { RULESET_STARTED } from './tournament-settings-checks';

/**
 * `update_tournament` in the draft engine (slice S5; rulings 1049, 1050, 1059.4, 1059.5; review
 * M1, M2, M3). Marie tells Claude "rename the Longsword Open, raise its cap to 64". The draft holds
 * each change and its value then; Apply asks the settings save itself with `checkOnly` before its
 * claim and again at the write, then saves only the changes, in one update.
 */

/** The Lyon Open's Longsword Open as a read finds it. */
const longsword = (over: SupabaseRow = {}): SupabaseRow => ({
  id: TOURNAMENT_1,
  event_id: EVENT,
  name: 'Longsword Open',
  status: 'published',
  weapon: 'Longsword',
  ruleset_code: 'TF_v1',
  ruleset_version: '1',
  format_json: null,
  max_participants: 48,
  max_waitlist: null,
  color: null,
  entrant_kind: 'individual',
  team_default_size: null,
  ...over,
});

const WORDS = { clears: [], rulesReset: false, mayEnd: false };
/** Renamed, and its cap raised, drafted from the Longsword Open as it was. */
const RENAME = tournamentSettingsAction(
  longsword() as never,
  { name: 'Longsword Open Feder', maxParticipants: 64 },
  WORDS,
);
const CHANGES = { name: 'Longsword Open Feder', maxParticipants: 64 };

/** The world: the Tournaments as each read finds them, the entrants and the phases. */
const world = (drafts: SupabaseRow[], tournaments: TableSeed, tables = {}) =>
  seededWith(
    {
      tournaments,
      registrations: { rows: [] },
      teams: { rows: [] },
      phases: { rows: [] },
      league_tournament_links: { rows: [] },
      ...tables,
    },
    drafts,
  );

beforeEach(() => {
  resetHarness();
  mockUpdateTournament.mockResolvedValue(null);
});

describe('the save of a Tournament settings draft', () => {
  it('saves a draft from Claude, ready, on its Tournament, and words each change', async () => {
    const db = world([], { rows: [longsword()] });

    const draft = await service().createDraftFromAction(EVENT, 'user-1', [RENAME], {
      source: 'mcp',
    });

    expect(draft.status).toBe('ready');
    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({
      draft_type: 'tournament_settings',
      tournament_id: TOURNAMENT_1,
      proposed_actions_json: [
        {
          kind: 'update_tournament',
          tournamentId: TOURNAMENT_1,
          name: 'Longsword Open',
          changes: CHANGES,
          before: { name: 'Longsword Open', maxParticipants: 48 },
          ...WORDS,
        },
      ],
    });
    expect(draft.readable).toEqual([
      {
        kind: 'update_tournament',
        tournament: 'Longsword Open',
        changes: [
          { field: 'name', before: 'Longsword Open', after: 'Longsword Open Feder' },
          { field: 'maxEntrants', before: 48, after: 64 },
        ],
        ...WORDS,
      },
    ]);
    expectNoRawIds(draft.readable);
  });

  it.each([
    ['no change', { ...RENAME, changes: {}, before: {} }, 'changes at least one setting'],
    [
      'its status',
      { ...RENAME, changes: { status: 'running' }, before: { status: 'draft' } },
      'Unrecognized key',
    ],
    [
      'a change with no value then',
      { ...RENAME, before: { name: 'Longsword Open' } },
      'as it was then',
    ],
    [
      'a Pool of 20',
      {
        ...RENAME,
        changes: {
          format: {
            start: 'pools',
            poolRounds: 1,
            cuts: [],
            ranking: 'last-round',
            ending: 'none',
            poolSize: 20,
            bracketSize: null,
          },
        },
        before: { format: null },
      },
      'A Pool size is 3 to 12.',
    ],
    ['no word of what follows', { ...RENAME, clears: ['everything'] }, 'what follows its change'],
  ])('saves a draft of %s as failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(action, { tournaments: { rows: [longsword()] } });
    expect(errors.join('; ')).toContain(words);
  });
});

describe('the Apply of a Tournament settings draft', () => {
  it('asks the save with checkOnly before its claim and at the write, then saves only the changes', async () => {
    const db = world([draftRow('tournament_settings', [RENAME])], { rows: [longsword()] });

    await service().applyDraft(EVENT, 'draft-1', 'user-1');

    expect(mockUpdateTournament.mock.calls).toEqual([
      [TOURNAMENT_1, CHANGES, 'user-1', { checkOnly: true }],
      [TOURNAMENT_1, CHANGES, 'user-1', { checkOnly: true }],
      [TOURNAMENT_1, CHANGES, 'user-1'],
    ]);
    // Before the claim and again at the write: this Event's Tournament only, by its id.
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      TOURNAMENT_SETTINGS_SELECT,
      TOURNAMENT_SETTINGS_SELECT,
    ]);
    expect(filtersFor(db.from, 'tournaments', 'eq')).toEqual([
      ['id', TOURNAMENT_1],
      ['event_id', EVENT],
      ['id', TOURNAMENT_1],
      ['event_id', EVENT],
    ]);
  });

  it.each([
    ['renamed since it was shown', longsword({ name: 'Sabre Open' })],
    ['its cap changed since', longsword({ max_participants: 50 })],
    ['gone, or another Event’s', null],
  ])('refuses before the claim a Tournament %s: the draft stays open', async (_case, now) => {
    const db = world([draftRow('tournament_settings', [RENAME])], { data: now, error: null });

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(db.writes).toEqual([]);
    expect(mockUpdateTournament).not.toHaveBeenCalled();
  });

  it('refuses before the claim in the owner’s code and words only, never its ids (M1)', async () => {
    mockUpdateTournament.mockRejectedValue(
      new ConflictException({
        reason: 'format_drops_phase',
        phase: 'single_elim',
        phaseId: TOURNAMENT_1,
        message:
          'This Tournament has a single_elim phase, so its format keeps it: delete the phase first.',
      }),
    );
    const db = world([draftRow('tournament_settings', [RENAME])], { rows: [longsword()] });

    const refused = await service()
      .applyDraft(EVENT, 'draft-1', 'user-1')
      .catch((e: unknown) => e);

    expect((refused as ConflictException).getResponse()).toEqual({
      code: 'format_drops_phase',
      message:
        'This Tournament has a single_elim phase, so its format keeps it: delete the phase first.',
    });
    expect(db.writes).toEqual([]);
  });

  it('refuses a coded 400 of the save in its code, and an uncoded one as not as shown', async () => {
    mockUpdateTournament.mockRejectedValueOnce(
      new BadRequestException({
        code: 'entrant_kind_field',
        field: 'maxWaitlist',
        message: 'A team Tournament has no waitlist.',
      }),
    );
    world([draftRow('tournament_settings', [RENAME])], { rows: [longsword()] });
    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'entrant_kind_field', message: 'A team Tournament has no waitlist.' },
    });

    mockUpdateTournament.mockRejectedValueOnce(
      new BadRequestException('The selected ruleset (x 2) does not exist.'),
    );
    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'event_changed' },
    });
  });

  it('refuses a ruleset move once the Tournament started, before the owner’s 403 (M3)', async () => {
    const move = tournamentSettingsAction(
      longsword() as never,
      { rulesetCode: 'custom_fal-1' },
      { ...WORDS, rulesReset: true },
    );
    const db = world(
      [draftRow('tournament_settings', [move])],
      { rows: [longsword({ status: 'running' })] },
      {
        events: {
          rows: [{ id: EVENT, organization_id: 'org-1', name: 'Lyon Open', status: 'running' }],
        },
      },
    );

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: RULESET_STARTED,
    });
    expect(mockUpdateTournament).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it.each([
    [
      'an entrant',
      { registrations: { rows: [{ id: 'r1', tournament_id: TOURNAMENT_1 }] } },
      'entrant_kind_settled',
    ],
    [
      'Pools',
      { phases: { rows: [{ id: 'p1', tournament_id: TOURNAMENT_1, type: 'pool', round: 1 }] } },
      'kind_locked_by_phase',
    ],
    [
      'a League link asked for',
      {
        league_tournament_links: {
          rows: [{ id: 'l1', tournament_id: TOURNAMENT_1, status: 'requested' }],
        },
      },
      'league_link_blocks_team',
    ],
  ])(
    'refuses a change of kind once it has %s, as its trigger would',
    async (_case, tables, reason) => {
      const toTeam = tournamentSettingsAction(longsword() as never, { entrantKind: 'team' }, WORDS);
      const db = world(
        [draftRow('tournament_settings', [toTeam])],
        { rows: [longsword()] },
        tables,
      );

      await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
        response: { code: reason },
      });
      expect(mockUpdateTournament).not.toHaveBeenCalled();
      expect(db.writes).toEqual([]);
    },
  );

  it('refuses a format of fewer pool rounds than exist, as its trigger would', async () => {
    const one = {
      start: 'pools',
      poolRounds: 1,
      cuts: [],
      ranking: 'last-round',
      ending: 'single_elim',
      poolSize: null,
      bracketSize: null,
    };
    const fewer = tournamentSettingsAction(longsword() as never, { format: one }, WORDS);
    const rounds = [1, 2].map((round) => ({
      id: `p${round}`,
      tournament_id: TOURNAMENT_1,
      type: 'pool',
      round,
    }));
    world(
      [draftRow('tournament_settings', [fewer])],
      { rows: [longsword()] },
      { phases: { rows: rounds } },
    );

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'format_below_rounds' },
    });
    expect(mockUpdateTournament).not.toHaveBeenCalled();
  });

  it('passes a trigger’s refusal at the write: nothing written, the draft closed failed (M2)', async () => {
    const settled = new ConflictException({
      reason: 'entrant_kind_settled',
      message: 'This Tournament already has entrants, so its kind cannot change.',
    });
    mockUpdateTournament
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(settled);
    const db = world([draftRow('tournament_settings', [RENAME])], { rows: [longsword()] });

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toBe(settled);
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'applied' }),
      expect.objectContaining({ status: 'failed' }),
    ]);
  });
});
