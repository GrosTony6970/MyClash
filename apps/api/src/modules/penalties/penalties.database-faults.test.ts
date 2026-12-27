import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DATABASE_REFUSED_MESSAGE, SEQUENCE_TAKEN_MESSAGE } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { PenaltiesService } from './penalties.service';

/**
 * Ruling 1148: on the pad's routes a failed database call answers by its code. A blip (no code, a
 * lost connection) is a 500, which the pad keeps and sends again by itself; a refusal the data
 * caused is a 400 in our words. A card whose number is taken says so (`sequence_taken`, the plan's
 * call 6): still a 400, so the pad's cure reads the sheet and sends the card once more.
 *
 * Before, each answered with the database's own English in a 400. The pad gave a queued card one
 * cure and then held it in Review, and a remembered undo read the 400 as a verdict and dropped the
 * undo with a "refused" notice.
 */

/** A failed fetch, as postgrest-js answers it: no code. */
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };
const NONE = { data: null, error: null };
const SEQUENCE_TAKEN = {
  code: '23505',
  message: 'duplicate key value violates unique constraint "match_penalties_match_id_sequence_key"',
  details: 'Key (match_id, sequence)=(m1, 4) already exists.',
  hint: '',
};
const PAD = { staffAccountId: 'staff-1' };
const CARD = {
  clientUuid: 'card-uuid',
  sequence: 4,
  registrationId: 'reg-red',
  directCard: 'yellow' as const,
  reason: 'late hit',
  occurredAt: '2026-11-30T10:00:00.000Z',
};
const MATCH_SELECT =
  'id, status, red_registration_id, blue_registration_id, red_team_id, blue_team_id, phase_id, ' +
  'locked_at, current_round, awaiting_round_advance, back_in_play_at, match_number_label, ' +
  'phases(type), ' +
  'match_rules(penalty_ruleset_id, ruleset_config), red_team:teams!matches_red_team_id_fkey(size), ' +
  'blue_team:teams!matches_blue_team_id_fkey(size)';

/** Paul (red) and Marc (blue) on a running Pool bout of the Tournament, its card rules pinned. */
function setup(over: Record<string, TableSeed> = {}) {
  const db = mockSupabase({
    matches: {
      rows: [
        {
          id: 'm1',
          status: 'running',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          locked_at: null,
          current_round: 1,
          awaiting_round_advance: false,
          match_rules: { penalty_ruleset_id: 'ruleset-1' },
        },
      ],
    },
    phases: { rows: [{ id: 'phase-1', tournament_id: 'tournament-1' }] },
    tournaments: { rows: [{ id: 'tournament-1', event_id: 'event-1' }] },
    events: { rows: [{ id: 'event-1', organization_id: 'org-1' }] },
    match_events: { rows: [] },
    penalty_rulesets: {
      rows: [{ id: 'ruleset-1', yellow_card_points: 0, accumulation_scope: 'match' }],
    },
    match_penalties: {
      rows: [{ id: 'card-1', match_id: 'm1', client_uuid: 'card-1-uuid', voided: false }],
      returning: { id: 'card-new' },
    },
    ...over,
  });
  const scoring = {
    recomputeMatchScore: vi.fn().mockResolvedValue(undefined),
    recomputeSheetAgain: vi.fn(),
  };
  const service = new PenaltiesService(
    db as never,
    scoring as never,
    undefined,
    undefined,
    undefined,
    undefined,
    fighterStatusDouble(),
  );
  return { db, scoring, service };
}

/** The error a door threw, or null when it answered. */
const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => error,
  );

/** The card table: the read of the pad id finds none, the insert answers `insert`, then `after`. */
const cardTable = (
  insert: { code: string; message: string },
  after: { data: unknown; error: null } = NONE,
): TableSeed => [NONE, { data: null, error: insert }, after];

describe('POST /matches/:id/penalties: a failed insert answers by its code (1148)', () => {
  it('a number another entry holds is a 400 coded sequence_taken, the pad’s cure', async () => {
    quietFailedCalls();
    const { db, scoring, service } = setup({ match_penalties: cardTable(SEQUENCE_TAKEN) });

    const error = await failureOf(service.createPenalty('m1', CARD, PAD));

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'sequence_taken',
      message: SEQUENCE_TAKEN_MESSAGE,
    });
    // The race read ran: a fresh pad id, so the number is what is taken.
    expect(selectsFor(db.from, 'match_penalties')).toEqual(['*', '*', '*']);
    expect(writesTo(db, 'match_penalties')).toHaveLength(1);
    expect(scoring.recomputeMatchScore).not.toHaveBeenCalled();
  });

  // The plan's call 7: Postgres speaks the server's language, and a German one says neither
  // "unique" nor "duplicate". The second send of one tap meets the first's row.
  it('a lost race is answered by the saved card, whatever language the text is in', async () => {
    const saved = { id: 'card-9', match_id: 'm1', client_uuid: 'card-uuid', card: 'yellow' };
    const german = {
      ...SEQUENCE_TAKEN,
      message:
        'doppelter Schlüsselwert verletzt Unique-Constraint »match_penalties_client_uuid_key«',
    };
    const { service } = setup({
      match_penalties: cardTable(german, { data: saved, error: null }),
    });

    await expect(service.createPenalty('m1', CARD, PAD)).resolves.toEqual(saved);
  });

  it('a blip on the insert is a fault in our words, sent again by the pad', async () => {
    quietFailedCalls();
    const { db, scoring, service } = setup({ match_penalties: cardTable(FETCH_FAILED) });

    const error = await failureOf(service.createPenalty('m1', CARD, PAD));

    expect(error).toEqual(new OwnWordsError('the write of match_penalties: no code'));
    // No race read: only a 23505 can be the other send's row.
    expect(selectsFor(db.from, 'match_penalties')).toEqual(['*', '*']);
    expect(scoring.recomputeMatchScore).not.toHaveBeenCalled();
  });

  it('another refusal of the insert is a 400 database_refused, never the database’s words', async () => {
    quietFailedCalls();
    const gone = {
      code: '23503',
      message: 'insert or update on table "match_penalties" violates foreign key constraint',
      details: 'Key (registration_id)=(reg-red) is not present in table "registrations".',
      hint: '',
    };
    const { service } = setup({ match_penalties: cardTable(gone) });

    const error = await failureOf(service.createPenalty('m1', CARD, PAD));

    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'database_refused',
      message: DATABASE_REFUSED_MESSAGE,
    });
  });
});

describe('the card door’s reads: a blip is a fault, never the database’s words (1148)', () => {
  it.each([
    ['matches', 'the read of matches: no code', MATCH_SELECT],
    ['phases', 'the read of phases: no code', 'id, tournament_id'],
    ['tournaments', 'the read of tournaments: no code', 'id, event_id'],
    ['events', 'the read of events: no code', 'id, organization_id'],
  ])('a blip on the read of %s is a 500, and nothing is written', async (table, words, select) => {
    quietFailedCalls();
    const { db, service } = setup({ [table]: { data: null, error: FETCH_FAILED } });

    const error = await failureOf(service.createPenalty('m1', CARD, PAD));

    expect(error).toEqual(new OwnWordsError(words));
    expect(selectsFor(db.from, table)).toEqual([select]);
    expect(db.writes).toEqual([]);
  });

  it('a blip on the read of the card’s offence in the card rules is a 500', async () => {
    quietFailedCalls();
    const { db, service } = setup({
      penalty_ruleset_entries: { data: null, error: FETCH_FAILED },
    });
    const offence = { ...CARD, directCard: undefined, reason: undefined, rulesetEntryId: 'e-1' };

    const error = await failureOf(service.createPenalty('m1', offence, PAD));

    expect(error).toEqual(new OwnWordsError('the read of penalty_ruleset_entries: no code'));
    expect(selectsFor(db.from, 'penalty_ruleset_entries')).toEqual(['*']);
    expect(db.writes).toEqual([]);
  });
});

/**
 * The pad's remembered undo reads the card rules first, then the cards and the protests
 * (`server-entries.ts`): a coded 400 there is a verdict that drops the undo. A blip must be a 500,
 * so the undo is kept and asked again.
 */
describe('the remembered undo’s reads: a blip is a 500, the undo kept (1148)', () => {
  it('GET /matches/:id/penalty-ruleset: a blip on the bout’s card rules', async () => {
    quietFailedCalls();
    const { db, service } = setup({ penalty_rulesets: { data: null, error: FETCH_FAILED } });

    const error = await failureOf(service.getEffectiveRulesetForMatch('m1'));

    expect(error).toEqual(new OwnWordsError('the read of penalty_rulesets: no code'));
    expect(selectsFor(db.from, 'penalty_rulesets')).toEqual(['*, penalty_ruleset_entries(*)']);
  });

  // A bout that pins no rules and finds no built-in id reads the built-in once more, entries and
  // all (`loadBuiltInPenaltyRuleset`): a blip on that second read.
  it('GET /matches/:id/penalty-ruleset: a blip on the second read of the built-in', async () => {
    quietFailedCalls();
    const { db, service } = setup({
      matches: {
        rows: [
          {
            id: 'm1',
            phase_id: 'phase-1',
            locked_at: null,
            match_rules: { penalty_ruleset_id: null },
          },
        ],
      },
      penalty_rulesets: [NONE, { data: null, error: FETCH_FAILED }],
    });

    const error = await failureOf(service.getEffectiveRulesetForMatch('m1'));

    expect(error).toEqual(new OwnWordsError('the read of penalty_rulesets: no code'));
    expect(selectsFor(db.from, 'penalty_rulesets')).toEqual([
      'id',
      '*, penalty_ruleset_entries(*)',
    ]);
  });

  it('GET /matches/:id/penalties: a blip on the list is a 500, never an empty list', async () => {
    quietFailedCalls();
    const { service } = setup({ match_penalties: { data: null, error: FETCH_FAILED } });

    const error = await failureOf(service.listMatchPenalties('m1'));

    expect(error).toEqual(new OwnWordsError('the read of match_penalties: no code'));
  });

  it('PATCH /match-penalties/:id/void: a blip on the read of the card writes nothing', async () => {
    quietFailedCalls();
    const { db, service } = setup({ match_penalties: { data: null, error: FETCH_FAILED } });

    const error = await failureOf(service.voidPenalty('card-1', { reason: 'undo' }, PAD));

    expect(error).toEqual(new OwnWordsError('the read of match_penalties: no code'));
    expect(db.writes).toEqual([]);
  });

  it('GET /matches/:id/penalty-scope: a blip on the prior cards is a 500, never "none"', async () => {
    quietFailedCalls();
    const { service } = setup({ match_penalties: { data: null, error: FETCH_FAILED } });

    const error = await failureOf(service.getPenaltyScopeForMatch('m1'));

    expect(error).toEqual(new OwnWordsError('the read of match_penalties: no code'));
  });
});
