import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { FrozenResultsGuard } from './frozen-results.guard';

/**
 * Ruling 222a: an archived Event's results are corrected as a completed Event's
 * are. An Event archives itself a day after its last Tournament is completed
 * and never comes back, so "frozen while completed" let an organiser change a
 * finished score directly from day two, with no review.
 */
const ORGANISER = 'a0000000-0000-4000-8000-000000000001';
const SUPER_ADMIN = 'a0000000-0000-4000-8000-000000000002';
const EVENT = 'e0000000-0000-4000-8000-000000000001';
const BOUT = 'b0000000-0000-4000-8000-000000000001';
const EXCHANGE = { id: 'c0000000-0000-4000-8000-000000000001', match_id: BOUT, voided: false };

function setup(status: string, over: Record<string, TableSeed> = {}) {
  const db = mockSupabase({
    matches: { rows: [{ id: BOUT, phase_id: 'phase-1' }] },
    phases: { rows: [{ id: 'phase-1', tournament_id: 'tournament-1' }] },
    tournaments: { rows: [{ id: 'tournament-1', event_id: EVENT }] },
    events: { rows: [{ id: EVENT, status }] },
    platform_roles: { rows: [{ user_id: SUPER_ADMIN, role: 'super_admin' }] },
    exchange_edit_requests: { rows: [], returning: { id: 'request-1' } },
    audit_log: { rows: [] },
    ...over,
  });
  return { db, guard: new FrozenResultsGuard(db as never, {} as never) };
}

/** What supabase-js answers when the fetch itself failed: no code. */
const FETCH_FAILED = {
  data: null,
  error: { code: '', message: 'TypeError: fetch failed', details: '', hint: '' },
};

const askToVoid = (guard: FrozenResultsGuard, userId: string) =>
  guard.guardExchangeMutation({
    exchange: EXCHANGE,
    requestType: 'void_exchange',
    reason: 'wrong side',
    userId,
  });

describe('FrozenResultsGuard', () => {
  it.each<[string, boolean]>([
    ['published', false],
    ['running', false],
    // A status nobody writes: a check that froze everything but "running" would pass the rest.
    ['pending', false],
    ['completed', true],
    ['archived', true],
  ])('a result write on a %s Event is frozen: %s', async (status, frozen) => {
    const { guard } = setup(status);
    const write = guard.assertResultMutationAllowed(BOUT, ORGANISER);
    // The object form: the pad and web-admin say it in their reader's language by its `code`.
    if (frozen)
      await expect(write).rejects.toEqual(
        new ConflictException({
          message: 'Event results are frozen',
          code: 'event_results_frozen',
        }),
      );
    else await expect(write).resolves.toBeUndefined();
  });

  it.each<[string, boolean]>([
    ['running', false],
    ['pending', false],
    ['completed', true],
    ['archived', true],
  ])('says whether a %s Event is over: %s', async (status, over) => {
    expect(await setup(status).guard.isEventOver(BOUT)).toBe(over);
  });

  it('lets a super admin change a result of an archived Event', async () => {
    const { guard } = setup('archived');
    await expect(guard.assertResultMutationAllowed(BOUT, SUPER_ADMIN)).resolves.toBeUndefined();
  });

  it('turns an organiser’s void on an archived Event into a request for a super admin', async () => {
    const { db, guard } = setup('archived');

    expect(await askToVoid(guard, ORGANISER)).toEqual({
      pendingReview: true,
      requestId: 'request-1',
      status: 'pending',
    });
    const [request] = writesTo(db, 'exchange_edit_requests');
    expect(request?.row).toMatchObject({
      event_id: EVENT,
      exchange_id: EXCHANGE.id,
      requested_by_user_id: ORGANISER,
      request_type: 'void_exchange',
      status: 'pending',
    });
  });

  // Ruling 258: a restore carries no reason, and a reviewer of either language reads the request.
  it.each<[string, string | null, string]>([
    ['the reason given, trimmed', '  wrong side ', 'wrong side'],
    ['no reason', null, 'Aucune raison donnée / No reason given'],
    ['a blank reason', '   ', 'Aucune raison donnée / No reason given'],
  ])('a request is saved with %s', async (_name, given, saved) => {
    const { db, guard } = setup('completed');

    await guard.guardExchangeMutation({
      exchange: EXCHANGE,
      requestType: 'revert_void_exchange',
      reason: given,
      userId: ORGANISER,
    });

    const [request] = writesTo(db, 'exchange_edit_requests');
    expect(request?.row).toMatchObject({
      reason: saved,
      requested_payload: { requestedReason: saved },
    });
  });

  it('lets the void through on a running Event, with no request', async () => {
    const { db, guard } = setup('running');
    expect(await askToVoid(guard, ORGANISER)).toBeNull();
    expect(writesTo(db, 'exchange_edit_requests')).toEqual([]);
  });

  it('lets a super admin void on an archived Event directly', async () => {
    const { db, guard } = setup('archived');
    expect(await askToVoid(guard, SUPER_ADMIN)).toBeNull();
    expect(writesTo(db, 'exchange_edit_requests')).toEqual([]);
  });
});

/**
 * The plan's call 8, ruling 1148: every queued hit, card and protest asks the guard. A blip on its
 * reads was folded into a fixed "… not found" 400: the pad gave the hit its one cure, then held it
 * in Review. A fault is a 500 now, which the pad sends again by itself; a row truly missing keeps
 * its 400.
 */
describe('FrozenResultsGuard: a failed read is not "not found"', () => {
  it.each([
    ['matches', 'id, phase_id'],
    ['phases', 'id, tournament_id'],
    ['tournaments', 'id, event_id'],
    ['events', 'id, status'],
  ])('a blip on the read of %s is a fault', async (table, columns) => {
    quietFailedCalls();
    const { db, guard } = setup('running', { [table]: FETCH_FAILED });

    await expect(guard.assertExchangeCreationAllowed(BOUT, ORGANISER)).rejects.toEqual(
      new OwnWordsError(`the read of ${table}: no code`),
    );
    expect(selectsFor(db.from, table)).toEqual([columns]);
  });

  it('a Match that is not there is still a 400 "not found"', async () => {
    const { guard } = setup('running', { matches: { rows: [] } });

    await expect(guard.assertExchangeCreationAllowed(BOUT, ORGANISER)).rejects.toEqual(
      new BadRequestException({ message: 'Match not found', code: 'match_not_found' }),
    );
  });

  it('a blip on the read of the waiting requests files no second request', async () => {
    quietFailedCalls();
    const { db, guard } = setup('archived', { exchange_edit_requests: FETCH_FAILED });

    await expect(askToVoid(guard, ORGANISER)).rejects.toEqual(
      new OwnWordsError('the read of exchange_edit_requests: no code'),
    );
    expect(writesTo(db, 'exchange_edit_requests')).toEqual([]);
  });

  it('a blip on the read of a request under review is a fault; a missing one is not found', async () => {
    quietFailedCalls();
    const blip = setup('archived', { exchange_edit_requests: FETCH_FAILED });
    await expect(blip.guard.loadPendingRequest('request-1')).rejects.toEqual(
      new OwnWordsError('the read of exchange_edit_requests: no code'),
    );

    const missing = setup('archived');
    await expect(missing.guard.loadPendingRequest('request-1')).rejects.toEqual(
      new BadRequestException('Exchange edit request request-1 not found'),
    );
  });
});

// Ruling 1148: the refusal a pad holds in Review is not made of a read that failed.
describe('a platform role that cannot be read on an over Event', () => {
  it.each<[string, (guard: FrozenResultsGuard) => Promise<unknown>]>([
    ['a result write', (guard) => guard.assertResultMutationAllowed(BOUT, SUPER_ADMIN)],
    ['a correction', (guard) => askToVoid(guard, SUPER_ADMIN)],
    ['a status', (guard) => guard.assertTournamentResultsOpen('tournament-1', SUPER_ADMIN)],
    ['the reconcile', (guard) => guard.tournamentResultsOpen('tournament-1', SUPER_ADMIN)],
  ])('%s: a fault, and no request is filed', async (_door, ask) => {
    const { db, guard } = setup('archived', { platform_roles: FETCH_FAILED });
    await expect(ask(guard)).rejects.toEqual(
      new OwnWordsError('the read of platform_roles: no code'),
    );
    expect(db.writes).toEqual([]);
  });
});

/**
 * The status reconcile asks it as a yes or no (slice B, B2): on an Event that is over its bouts
 * stay as they are, but a super admin's correction there moves them.
 */
describe('FrozenResultsGuard.tournamentResultsOpen', () => {
  it.each<[string, string, boolean]>([
    ['running', ORGANISER, true],
    ['completed', ORGANISER, false],
    ['archived', ORGANISER, false],
    ['completed', SUPER_ADMIN, true],
  ])('an Event %s, asked for %s: %s', async (status, userId, open) => {
    const { guard } = setup(status);
    expect(await guard.tournamentResultsOpen('tournament-1', userId)).toBe(open);
    const refusal = guard.assertTournamentResultsOpen('tournament-1', userId);
    await (open ? expect(refusal).resolves.toBeUndefined() : expect(refusal).rejects.toThrow());
  });
});
