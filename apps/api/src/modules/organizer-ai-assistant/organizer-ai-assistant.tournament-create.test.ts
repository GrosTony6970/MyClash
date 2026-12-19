import { beforeEach, describe, expect, it } from 'vitest';
import type { TournamentFormat } from '@myclash/types/tournament-format';
import { writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { mockCreateTournament, resetHarness, service } from './organizer-ai-assistant.harness';
import {
  DRAFTS,
  draftRow,
  EVENT,
  savedErrors,
  seeded,
} from './organizer-ai-assistant.row-drafts.fixtures';

/**
 * `create_tournament` grows for Claude (slice S5; rulings 1049, 1050, 1059.1, review M6). Marie
 * tells Claude "add a Longsword Open: Pools of 6, two pool rounds, the top 16 to a bracket, 48
 * places". The draft holds every setting; the draft check parses it with Create Tournament's own
 * schema and kind rule, and Apply passes exactly what that parse answers. A draft of the chat or
 * the form is read for its five fields only: a stray cap its model wrote is never applied.
 */

/** Pools of 6, two pool rounds, the top 16 to a bracket of 16. */
const TWO_ROUNDS: TournamentFormat = {
  start: 'pools',
  poolRounds: 2,
  cuts: [{ goOn: 16, by: 'overall', tiers: null }],
  ranking: 'last-round',
  ending: 'single_elim',
  poolSize: 6,
  bracketSize: 16,
};

/** Claude's Longsword Open, a team Tournament of 3 with every setting set. */
const LONGSWORD = {
  kind: 'create_tournament',
  name: 'Longsword Open',
  slug: 'longsword-open',
  weapon: 'Longsword',
  rulesetCode: 'TF_v1',
  rulesetVersion: '1.0.0',
  format: TWO_ROUNDS,
  entrantKind: 'team',
  teamDefaultSize: 3,
  blindLineUp: true,
  maxParticipants: 48,
  color: 'amber',
};

/** A ready draft of these actions, from `source`. */
const draftOf = (actions: unknown[], source: string): SupabaseRow => ({
  ...draftRow('tournament_config', actions),
  source,
});

beforeEach(() => {
  resetHarness();
  mockCreateTournament.mockResolvedValue({ id: 't-created' });
});

describe("Claude's new Tournament", () => {
  it('saves ready, and words every setting it holds, with no id', async () => {
    seeded([]);

    const draft = await service().createDraftFromAction(EVENT, 'user-1', [LONGSWORD], {
      source: 'mcp',
    });

    expect(draft.status).toBe('ready');
    expect(draft.readable).toEqual([
      {
        kind: 'create_tournament',
        name: 'Longsword Open',
        slug: 'longsword-open',
        weapon: 'Longsword',
        rulesetCode: 'TF_v1',
        rulesetVersion: '1.0.0',
        entrantKind: 'team',
        teamSize: 3,
        blindLineUp: true,
        wholeFormat: {
          name: 'Two pool rounds, then single elimination',
          start: 'pools',
          poolRounds: 2,
          ending: 'single_elim',
          poolSize: 6,
          bracketSize: 16,
        },
        maxEntrants: 48,
        color: 'amber',
      },
    ]);
    expectNoRawIds(draft.readable);
  });

  it('is created at Apply with exactly the request its check parsed', async () => {
    seeded([draftOf([LONGSWORD], 'mcp')]);

    await service().applyDraft(EVENT, 'draft-1', 'user-1');

    expect(mockCreateTournament).toHaveBeenCalledTimes(1);
    expect(mockCreateTournament).toHaveBeenCalledWith(
      EVENT,
      {
        name: 'Longsword Open',
        slug: 'longsword-open',
        weapon: 'Longsword',
        rulesetCode: 'TF_v1',
        rulesetVersion: '1.0.0',
        format: TWO_ROUNDS,
        entrantKind: 'team',
        teamDefaultSize: 3,
        blindLineUp: true,
        maxParticipants: 48,
        color: 'amber',
      },
      'user-1',
    );
  });

  it.each([
    [
      'a waiting list on a team Tournament',
      { maxWaitlist: 10 },
      'A team Tournament has no waitlist.',
    ],
    [
      'a Swiss start on a team Tournament',
      { format: { ...TWO_ROUNDS, start: 'swiss', poolRounds: 1, cuts: [] } },
      'A team Tournament runs no Swiss',
    ],
    ['a Pool of 20', { format: { ...TWO_ROUNDS, poolSize: 20 } }, 'A Pool size is 3 to 12.'],
    ['a cap of 0', { maxParticipants: 0 }, 'Tournament maxParticipants:'],
    ['a team of 11', { teamDefaultSize: 11 }, 'Tournament teamDefaultSize:'],
  ])('saves a draft of %s as failed, in the owner’s words', async (_case, over, words) => {
    const errors = await savedErrors({ ...LONGSWORD, ...over });
    expect(errors.join('; ')).toContain(words);
  });

  it('refuses an edit of its actions (the PATCH) that breaks the format', async () => {
    const db = seeded([draftOf([LONGSWORD], 'mcp')]);
    const broken = { ...LONGSWORD, format: { ...TWO_ROUNDS, bracketSize: 12 } };

    await service().updateDraft(EVENT, 'draft-1', 'user-1', { proposedActions: [broken] });

    const [write] = writesTo(db, DRAFTS);
    expect(write?.row).toMatchObject({ status: 'failed' });
    const { errors } = (write?.row as { validation_state: { errors: string[] } }).validation_state;
    expect(errors).toContain(
      'Tournament format.bracketSize: A bracket size is 4, 8, 16, 32, 64 or 128.',
    );
  });
});

/** Review M6: the chat's model is told five fields; a sixth it writes anyway is never applied. */
describe("the chat's new Tournament", () => {
  const STRAY = {
    kind: 'create_tournament',
    name: 'Sabre Open',
    slug: 'sabre-open',
    maxParticipants: 48,
    entrantKind: 'team',
    format: TWO_ROUNDS,
  };

  it('is created with its five fields only, its whole format and cap left out', async () => {
    seeded([draftOf([{ ...STRAY, format: 'pools-only' }], 'chat')]);

    await service().applyDraft(EVENT, 'draft-1', 'user-1');

    const [, dto] = mockCreateTournament.mock.calls[0]!;
    expect(dto).toEqual({
      name: 'Sabre Open',
      slug: 'sabre-open',
      rulesetCode: 'TF_v1',
      format: expect.objectContaining({ start: 'pools', ending: 'none' }),
    });
  });

  it('shows none of those settings either', async () => {
    seeded([]);

    const draft = await service().createDraftFromAction(
      EVENT,
      'user-1',
      [{ ...STRAY, format: 'pools-only' }],
      { source: 'chat' },
    );

    expect(draft.readable).toEqual([
      { kind: 'create_tournament', name: 'Sabre Open', slug: 'sabre-open', format: 'pools-only' },
    ]);
  });

  it('refuses a whole format, which only Claude drafts', async () => {
    seeded([]);

    const draft = await service().createDraftFromAction(EVENT, 'user-1', [STRAY], {
      source: 'chat',
    });

    expect(draft.status).toBe('failed');
    expect((draft.validationState as { errors: string[] }).errors.join('; ')).toContain(
      'Tournament format must be one of',
    );
  });

  it('refuses a slug Create Tournament refuses, in its schema’s words (m-3)', async () => {
    const db = seeded([]);

    const draft = await service().createDraftFromAction(
      EVENT,
      'user-1',
      [{ kind: 'create_tournament', name: 'Sabre Open', slug: 'Sabre Open' }],
      { source: 'chat' },
    );

    expect(draft.status).toBe('failed');
    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({ status: 'failed' });
    expect((draft.validationState as { errors: string[] }).errors.join('; ')).toContain(
      'Slug must be lowercase letters, digits, and hyphens',
    );
  });
});
