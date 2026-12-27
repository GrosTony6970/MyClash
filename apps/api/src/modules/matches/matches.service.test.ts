import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  mockSupabase,
  queriedTables,
  scopedTo,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { DATABASE_REFUSED_MESSAGE, SEQUENCE_TAKEN_MESSAGE } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { MatchesService } from './matches.service';
import { rulesOf, withStampedRules } from '../phases/match-rules.fixtures';

/** What supabase-js answers when the fetch itself failed: no code. */
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };

// ── Mocks ──────────────────────────────────────────────────────────────────

const mockScoring = {
  recomputeMatchScore: vi.fn().mockResolvedValue({ redScore: 0, blueScore: 0 }),
  recomputeSheetAgain: vi.fn().mockResolvedValue({ redScore: 0, blueScore: 0 }),
  // Every correction asks before it writes: `matches.correction-doors.test.ts`.
  assertCorrectionLands: vi.fn().mockResolvedValue(undefined),
};
/**
 * The service no longer injects the two schedulers directly. Every write of a
 * match time goes through the refresher, which owns calling both — see
 * `match-alert-refresher.service.ts` for why one call replaced two.
 */
const mockMatchAlerts = {
  refresh: vi.fn().mockResolvedValue(undefined),
};
/** Both Fighters are on the bout: a bout waiting for one takes no hit (`bout-sides.doors.test.ts`). */
const BOTH_FIGHTERS = { red_registration_id: 'reg-red', blue_registration_id: 'reg-blue' };
const mockFrozenResults = {
  assertExchangeCreationAllowed: vi.fn().mockResolvedValue(undefined),
  guardExchangeMutation: vi.fn().mockResolvedValue(null),
  closeAnswered: vi.fn().mockResolvedValue(undefined),
};

/**
 * One service over a Supabase double that routes by TABLE NAME, built per test.
 *
 * The shape this replaced reprogrammed a single module-level `fromMock` per test
 * with `mockReturnValueOnce` chains, so every answer was positional: insert one
 * `from()` call anywhere in a method and every later answer shifted by one while
 * the suite stayed green. That is a live defect class in this file's history —
 * adding the round-state fetch to `createExchange` broke every sequenced test
 * for it — and `vi.clearAllMocks()` does not drain the once-queue, so a test
 * leaving chains unconsumed reached into the next one.
 *
 * A seed per table removes the coupling: a new query on a different table cannot
 * move anyone else's answer, and a table nobody declared throws instead of
 * quietly resolving to `{ data: null }`.
 */
function makeService(seed: Record<string, TableSeed>, opts?: { frozen?: boolean }) {
  // A bout never reset: `createExchange` reads its last reset (ruling 290).
  const supabase = mockSupabase(...withStampedRules({ match_events: { rows: [] }, ...seed }));
  // The placement service is doubled, not exercised. It makes reads of its own —
  // the sheet, the phases, the strip's occupants — and this file seeds a table
  // per query, so running it for real would need every one of those in every
  // fixture. What it does is owned by `match-placement.service.test.ts`; what
  // this file owns is the BATCH each route hands it.
  const placement = { placeMatches: vi.fn(() => Promise.resolve()) };
  const service = new MatchesService(
    supabase as never,
    mockScoring as never,
    mockMatchAlerts as never,
    placement as never,
    // The per-bout referee door's checker: `matches.referee-crew.test.ts` owns it.
    {} as never,
    opts?.frozen ? (mockFrozenResults as never) : undefined,
  );
  return { service, supabase, placement };
}

/**
 * Everything `getMatchSummary` reads for one bout.
 *
 * Nine tables, not the three the old fixture named. `events`,
 * `referee_assignments` and the `matches` read were all answered by a
 * blanket `{ data: null }` fallback that no one chose — the shared double throws
 * on an undeclared table, which is how this became the real surface. The reads
 * themselves are `matchSummaries`' (`match-summaries.test.ts`).
 *
 * `matches.lice_id` is null on purpose: a piste id here would send the summary
 * on to `lices`, and that table would then have to be declared too.
 * `referee_assignments: []` short-circuits `referee_skills` the same way.
 * The bout's copy of its rules names no format: every bout holds a copy.
 */
const summarySeed = (
  view: Record<string, unknown>,
  extra: Record<string, TableSeed> = {},
): Record<string, TableSeed> => ({
  vw_tournament_query_matches: { rows: [view] },
  tournaments: { rows: [{ id: 't1', weapon: 'longsword' }] },
  events: { rows: [{ id: 'event-1', timezone: 'UTC' }] },
  matches: { rows: [{ id: view['match_id'], lice_id: null, match_rules: { ruleset_config: {} } }] },
  referee_assignments: { rows: [] },
  ...extra,
});

// ── Tests ──────────────────────────────────────────────────────────────────

/** Two Lices of the Match's Event and one of another Event. */
const LICES: Array<Record<string, unknown>> = [
  { id: 'lice-1', event_id: 'event-1' },
  { id: 'lice-9', event_id: 'event-1' },
  { id: 'lice-elsewhere', event_id: 'event-2' },
];

/** The Match's Event, as the embed that reaches it returns it. */
const IN_EVENT_1 = { phases: { tournaments: { event_id: 'event-1' } } };

describe('MatchesService', () => {
  // The collaborators stay module-level and their call counts are asserted per
  // test, so they still need clearing. `clearAllMocks` resets calls and results
  // but not implementations, which is what keeps the `mockResolvedValue`
  // defaults above alive.
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Match summary — canonical roundCode ──────────────────────────────────

  describe('getMatchSummary', () => {
    it('returns roundCode built via the shared helper for a pool match', async () => {
      // The scoreboard used to render `match_number_label` raw, while the
      // pool list re-formatted client-side via formatRoundCode. Same match,
      // two different visible codes. Push the build into the backend so
      // both surfaces render the same `roundCode` field.
      //
      // Fixture: longsword tournament, pool A (sort_order=0 → number 1),
      // match label `L1-PA-M1` → formatRoundCode yields `LSW-P1-M1`
      // (the bare match sequence is pulled from the compound label).
      const { service: summaryService } = makeService(
        summarySeed(
          {
            match_id: 'm1',
            match_number_label: 'L1-PA-M1',
            status: 'scheduled',
            pool_id: 'p1',
            pool_name: 'Pool A',
            bracket_round: null,
            red_name: 'Alice',
            blue_name: 'Bob',
            red_club: 'AAA',
            blue_club: 'BBB',
            tournament_id: 't1',
            event_id: 'event-1',
          },
          { pools: { rows: [{ id: 'p1', sort_order: 0 }] } },
        ),
      );

      const result = (await summaryService.getMatchSummary('m1')) as { roundCode: string };

      expect(result.roundCode).toBe('LSW-P1-M1');
    });

    it('reads bracketSize from phases.config_json so bracket matches render LSW-B-R16-M1', async () => {
      // After stamping match_number_label on bracket matches, the scoreboard
      // had to ALSO fetch the phase's bracketSize to translate
      // bracket_round → R16/QF/SF/F. Without this, the code fell back to
      // B{round} and diverged from the bracket-card label.
      const { service: summaryService } = makeService(
        summarySeed(
          {
            match_id: 'm-r16-1',
            match_number_label: '1',
            status: 'scheduled',
            pool_id: null,
            pool_name: null,
            bracket_round: 1,
            red_name: 'Alice',
            blue_name: 'Bob',
            red_club: null,
            blue_club: null,
            tournament_id: 't1',
            event_id: 'event-1',
            phase_id: 'phase-1',
          },
          { phases: { rows: [{ id: 'phase-1', config_json: { bracketSize: 16 } }] } },
        ),
      );

      const result = (await summaryService.getMatchSummary('m-r16-1')) as { roundCode: string };

      expect(result.roundCode).toBe('LSW-B-R16-M1');
    });

    // The builder answers a map; "no entry" is this route's 404, word for word
    // the one `getMatch` gives.
    it('answers a bout the view does not hold with the 404 of an unknown bout', async () => {
      const { service: summaryService } = makeService({
        vw_tournament_query_matches: { rows: [] },
      });

      await expect(summaryService.getMatchSummary('nowhere')).rejects.toEqual(
        new NotFoundException({ message: 'Match not found', code: 'match_not_found' }),
      );
    });
  });

  // listExchanges returns raw snake_case from Supabase, but the scoring
  // pad's ExchangeRow type is camelCase (occurredAt/scoringSide/
  // scoreDelta) and the timeline reads clockTimeMs. Map the row so the
  // FE renders fighter, delta and match-clock time on exchange rows.
  describe('listExchanges — camelCase mapping', () => {
    const RAW_ROW = {
      id: 'ex-1',
      match_id: 'm1',
      sequence: 1,
      type: 'clean',
      voided: false,
      occurred_at: '2026-05-05T10:00:00.000Z',
      clock_time_ms: 90_000,
      first_striker_color: 'red',
      red_score_delta: 2,
      blue_score_delta: 0,
      afterblow_value: null,
    };

    it('maps a raw clean/red row to scoringSide + scoreDelta + clockTimeMs', async () => {
      const { service: listService } = makeService({ exchanges: { rows: [RAW_ROW] } });

      const result = (await listService.listExchanges('m1')) as Array<Record<string, unknown>>;

      expect(result[0]).toMatchObject({
        id: 'ex-1',
        occurredAt: '2026-05-05T10:00:00.000Z',
        clockTimeMs: 90_000,
        scoringSide: 'red',
        scoreDelta: 2,
      });
    });

    /**
     * The timeline renders these in the order they arrive, and a bout replays
     * from them. Seeded out of order because the old canned chain answered with
     * whatever the fixture held whatever was asked — so `.order('sequence')`
     * could have been reversed, or absent, with nothing to say so.
     */
    it('returns the exchanges in sequence order, not in fixture order', async () => {
      const { service: listService } = makeService({
        exchanges: {
          rows: [
            { ...RAW_ROW, id: 'ex-3', sequence: 3 },
            { ...RAW_ROW, id: 'ex-1', sequence: 1 },
            { ...RAW_ROW, id: 'ex-2', sequence: 2 },
          ],
        },
      });

      const result = (await listService.listExchanges('m1')) as Array<Record<string, unknown>>;

      expect(result.map((row) => row['id'])).toEqual(['ex-1', 'ex-2', 'ex-3']);
    });

    it('reads only the exchanges of the bout it was asked for', async () => {
      const { service: listService } = makeService({
        exchanges: {
          rows: [RAW_ROW, { ...RAW_ROW, id: 'other-bout', match_id: 'm2', sequence: 1 }],
        },
      });

      const result = (await listService.listExchanges('m1')) as Array<Record<string, unknown>>;

      expect(result.map((row) => row['id'])).toEqual(['ex-1']);
    });
  });

  // ── Idempotency on client_uuid ────────────────────────────────────────────

  /**
   * A bout ready to be scored, for the `matches` read `createExchange` makes.
   *
   * ONE row answers both reads on that table — the round-state fetch and
   * `getAfterblowMode` — because a seeded table filters rather than replaying a
   * queue. Under the old shape those were two positional entries, and inserting
   * either one shifted every later answer in the test.
   */
  const scorableMatch = (over: Record<string, unknown> = {}) => ({
    matches: {
      rows: [
        {
          id: 'm1',
          ...BOTH_FIGHTERS,
          current_round: 1,
          awaiting_round_advance: false,
          // The bout's copy of its rules: what `getAfterblowMode` reads.
          match_rules: { ruleset_config: {}, scoring_config_json: { afterblowMode: 'full' } },
          ...over,
        },
      ],
    },
  });

  const NEW_EXCHANGE = { data: null, error: null };
  /** A 23505 as PostgREST sends it: the retry reads its code (the plan's call 7). */
  const UUID_TAKEN = {
    code: '23505',
    message: 'duplicate key value violates unique constraint "exchanges_client_uuid_key"',
    details: 'Key (client_uuid)=(uuid-abc) already exists.',
    hint: null,
  };
  const SEQUENCE_TAKEN = {
    code: '23505',
    message: 'duplicate key value violates unique constraint "exchanges_match_id_sequence_key"',
    details: 'Key (match_id, sequence)=(m1, 1) already exists.',
    hint: null,
  };

  describe('createExchange — idempotency', () => {
    it('returns existing exchange when client_uuid already exists (no duplicate insert)', async () => {
      const existingExchange = { id: 'ex-1', client_uuid: 'uuid-abc', match_id: 'm1', sequence: 1 };
      const { service: exchangeService, supabase } = makeService({
        exchanges: { rows: [existingExchange] },
        matches: { rows: [{ id: 'm1', status: 'running', back_in_play_at: null }] },
      });

      const result = await exchangeService.createExchange('m1', {
        clientUuid: 'uuid-abc',
        sequence: 1,
        type: 'clean',
        occurredAt: new Date().toISOString(),
        firstStrikerColor: 'red',
        firstStrikeValue: 1,
      });

      // Returns existing without calling insert
      expect((result as { id: string }).id).toBe('ex-1');
      expect(supabase.writes).toEqual([]);
      // Short-circuits before the round-state read: the only read of `matches` is
      // the replay's own (`scoreReplayedHit`), and this would name a second one if
      // the idempotent return ever stopped returning early.
      expect(selectsFor(supabase.from, 'matches')).toEqual(['status, back_in_play_at']);
      // The bout is scored again: a first recompute that threw left its score stale.
      // (`scoreReplayedHit`; an over Event's replay is `matches.replay-over-event.test.ts`.)
      expect(mockScoring.recomputeSheetAgain).toHaveBeenCalledWith('m1', undefined);
    });

    // A `client_uuid` is unique across every bout. A hit saved for bout m2, sent again to m1, is
    // not m1's: answering it "saved" handed back m2's row, and the replay scored m1 against
    // the time of m2's hit (past m1's back-in-play mark).
    const OTHER_BOUTS_HIT = { id: 'ex-9', client_uuid: 'uuid-abc', match_id: 'm2', sequence: 4 };
    const HIT_AGAIN = {
      clientUuid: 'uuid-abc',
      sequence: 1,
      type: 'clean' as const,
      occurredAt: '2026-10-03T10:00:00.000Z',
      firstStrikerColor: 'red' as const,
      firstStrikeValue: 1,
    };

    it("refuses a hit id another bout's hit holds, and scores nothing", async () => {
      const { service: exchangeService, supabase } = makeService({
        exchanges: { rows: [OTHER_BOUTS_HIT] },
        matches: { rows: [{ id: 'm1', status: 'running', back_in_play_at: null }] },
      });

      await expect(exchangeService.createExchange('m1', HIT_AGAIN)).rejects.toEqual(
        new BadRequestException({
          message: 'This id is the id of another hit',
          code: 'entry_id_taken',
        }),
      );
      expect(supabase.writes).toEqual([]);
      expect(mockScoring.recomputeMatchScore).not.toHaveBeenCalled();
    });

    // "Could not read the saved hit" is not "not saved": the refusals after the read would
    // answer a hit the server holds, and the pad would file it as refused.
    it('a failed read of the saved hit is an error, and nothing is written', async () => {
      const { service: exchangeService, supabase } = makeService({
        exchanges: { data: null, error: { message: 'connection reset' } },
        ...scorableMatch({ status: 'running', back_in_play_at: null }),
      });

      await expect(exchangeService.createExchange('m1', HIT_AGAIN)).rejects.toThrow(
        'Could not read a saved hit: connection reset',
      );
      expect(supabase.writes).toEqual([]);
    });

    // On the race path too: a failed read there fell into the sequence retries, which met the
    // same id three times and answered a 400, terminal in the pad's queue, for a saved hit.
    it('a failed read on the race path is an error too, and nothing more is written', async () => {
      const { service: exchangeService, supabase } = makeService({
        exchanges: [
          NEW_EXCHANGE,
          { data: null, error: UUID_TAKEN },
          { data: null, error: { message: 'connection reset' } },
        ],
        ...scorableMatch({ status: 'running', back_in_play_at: null }),
      });

      await expect(exchangeService.createExchange('m1', HIT_AGAIN)).rejects.toThrow(
        'Could not read a saved hit: connection reset',
      );
      expect(writesTo(supabase, 'exchanges')).toHaveLength(1);
    });

    it("refuses it on the race path too, when another bout's hit took the id first", async () => {
      const { service: exchangeService, supabase } = makeService({
        exchanges: [
          NEW_EXCHANGE,
          { data: null, error: UUID_TAKEN },
          { data: OTHER_BOUTS_HIT, error: null },
        ],
        ...scorableMatch({ status: 'running', back_in_play_at: null }),
      });

      await expect(exchangeService.createExchange('m1', HIT_AGAIN)).rejects.toEqual(
        new BadRequestException({
          message: 'This id is the id of another hit',
          code: 'entry_id_taken',
        }),
      );
      expect(writesTo(supabase, 'exchanges')).toHaveLength(1);
      expect(mockScoring.recomputeMatchScore).not.toHaveBeenCalled();
    });

    it('inserts new exchange when client_uuid is fresh', async () => {
      const newExchange = { id: 'ex-new', client_uuid: 'uuid-new', match_id: 'm1', sequence: 2 };
      const { service: exchangeService, supabase } = makeService({
        // Read then written: the idempotency check must miss, and the insert has
        // to hand back the row the caller returns. A queue is the shape for that
        // pair — but it is now scoped to ONE table, so the `matches` read between
        // them cannot shift it.
        exchanges: [NEW_EXCHANGE, { data: newExchange, error: null }],
        ...scorableMatch(),
      });

      const result = await exchangeService.createExchange('m1', {
        clientUuid: 'uuid-new',
        sequence: 2,
        type: 'clean',
        occurredAt: new Date().toISOString(),
        firstStrikerColor: 'red',
        firstStrikeValue: 1,
      });

      expect((result as { id: string }).id).toBe('ex-new');
      expect(writesTo(supabase, 'exchanges')[0]?.row).toMatchObject({
        client_uuid: 'uuid-new',
        match_id: 'm1',
        sequence: 2,
      });
      // Score IS recomputed after new insert. No time: this body has no `sentAt`.
      expect(mockScoring.recomputeMatchScore).toHaveBeenCalledWith('m1', undefined);
    });

    it('appends at the server next sequence when a stale pad sequence collides', async () => {
      // A pad whose local counter reset (mid-match reload / device swap) POSTs
      // sequence 1 while the server already holds 1..12. The offline outbox
      // gives a 400 one cure, then holds the hit in Review, so createExchange
      // appends instead of rejecting: retry with the server's max(sequence)+1.
      const appended = { id: 'ex-13', client_uuid: 'uuid-stale', match_id: 'm1', sequence: 13 };
      const { service: exchangeService, supabase } = makeService({
        exchanges: [
          NEW_EXCHANGE, // client_uuid fresh
          { data: null, error: SEQUENCE_TAKEN },
          NEW_EXCHANGE, // still not a client_uuid dup
          { data: { sequence: 12 }, error: null }, // server max(sequence)
          { data: appended, error: null }, // the retry
        ],
        ...scorableMatch(),
      });

      const result = await exchangeService.createExchange('m1', {
        clientUuid: 'uuid-stale',
        sequence: 1,
        type: 'clean',
        occurredAt: new Date().toISOString(),
        firstStrikerColor: 'red',
        firstStrikeValue: 1,
      });

      expect((result as { sequence: number }).sequence).toBe(13);
      // The SECOND insert is the retry. Named by position in the recorded
      // writes rather than by which chain variable happened to receive it.
      expect(writesTo(supabase, 'exchanges')[1]?.row).toMatchObject({ sequence: 13 });
      expect(mockScoring.recomputeMatchScore).toHaveBeenCalledWith('m1', undefined);
    });

    // Ruling 1153: a read of the next sequence that fails is a fault (a 500 the pad sends again),
    // never sequence 1, which collided again and filed the hit in Review.
    it('a failed read of the next sequence is a fault, and nothing more is written', async () => {
      quietFailedCalls();
      const { service: exchangeService, supabase } = makeService({
        exchanges: [
          NEW_EXCHANGE,
          { data: null, error: { code: '23505', message: 'duplicate key value' } },
          NEW_EXCHANGE,
          { data: null, error: { code: '', message: 'TypeError: fetch failed' } },
        ],
        ...scorableMatch(),
      });

      await expect(exchangeService.createExchange('m1', HIT_AGAIN)).rejects.toEqual(
        new OwnWordsError('the read of exchanges: no code'),
      );
      expect(selectsFor(supabase.from, 'exchanges')).toEqual(['*', '*', '*', 'sequence']);
      expect(writesTo(supabase, 'exchanges')).toHaveLength(1);
      expect(mockScoring.recomputeMatchScore).not.toHaveBeenCalled();
    });

    // Ruling 1148, the plan's call 6: the collision left after the server's own tries says so.
    // Still a 400: the pad's cure reads the sheet and sends once more, then holds it by this code.
    it('a sequence still taken after three appends is a 400 coded sequence_taken', async () => {
      quietFailedCalls();
      const { service: exchangeService, supabase } = makeService({
        exchanges: [
          NEW_EXCHANGE, // client_uuid fresh
          { data: null, error: SEQUENCE_TAKEN },
          NEW_EXCHANGE, // still not a client_uuid dup
          { data: { sequence: 12 }, error: null },
          { data: null, error: SEQUENCE_TAKEN },
          { data: { sequence: 13 }, error: null },
          { data: null, error: SEQUENCE_TAKEN },
          { data: { sequence: 14 }, error: null },
          { data: null, error: SEQUENCE_TAKEN },
        ],
        ...scorableMatch(),
      });

      const refused = await exchangeService.createExchange('m1', HIT_AGAIN).then(
        () => null,
        (error: unknown) => error,
      );

      expect(refused).toBeInstanceOf(BadRequestException);
      expect((refused as BadRequestException).getResponse()).toEqual({
        code: 'sequence_taken',
        message: SEQUENCE_TAKEN_MESSAGE,
      });
      const rows = writesTo(supabase, 'exchanges').map((write) => write.row);
      expect(rows.map((row) => (row as { sequence: number }).sequence)).toEqual([1, 13, 14, 15]);
      expect(mockScoring.recomputeMatchScore).not.toHaveBeenCalled();
    });

    // The plan's call 7: by the code, not the text. Postgres speaks the server's language, and a
    // server set to German says neither "unique" nor "duplicate".
    it('appends by the code of the collision, whatever language its text is in', async () => {
      const appended = { id: 'ex-13', client_uuid: 'uuid-abc', match_id: 'm1', sequence: 13 };
      const { service: exchangeService, supabase } = makeService({
        exchanges: [
          NEW_EXCHANGE,
          {
            data: null,
            error: {
              ...SEQUENCE_TAKEN,
              message:
                'doppelter Schlüsselwert verletzt Unique-Constraint »exchanges_match_id_sequence_key«',
            },
          },
          NEW_EXCHANGE,
          { data: { sequence: 12 }, error: null },
          { data: appended, error: null },
        ],
        ...scorableMatch(),
      });

      await expect(exchangeService.createExchange('m1', HIT_AGAIN)).resolves.toBe(appended);
      expect(writesTo(supabase, 'exchanges')[1]?.row).toMatchObject({ sequence: 13 });
    });

    // Ruling 1148: a blip on the insert is a fault (a 500), which the pad sends again by itself.
    // As a 400 it took the pad's one cure, then went to Review.
    it('a blip on the insert is a fault at once, tried no other way', async () => {
      quietFailedCalls();
      const { service: exchangeService, supabase } = makeService({
        exchanges: [
          NEW_EXCHANGE,
          {
            data: null,
            error: FETCH_FAILED,
          },
        ],
        ...scorableMatch(),
      });

      await expect(exchangeService.createExchange('m1', HIT_AGAIN)).rejects.toEqual(
        new OwnWordsError('the write of exchanges: no code'),
      );
      expect(selectsFor(supabase.from, 'exchanges')).toEqual(['*', '*']);
      expect(writesTo(supabase, 'exchanges')).toHaveLength(1);
      expect(mockScoring.recomputeMatchScore).not.toHaveBeenCalled();
    });

    it('a refusal of the insert that is no collision is a 400 database_refused, at once', async () => {
      quietFailedCalls();
      const boutGone = {
        code: '23503',
        message:
          'insert or update on table "exchanges" violates foreign key constraint "exchanges_match_id_fkey"',
        details: 'Key (match_id)=(m1) is not present in table "matches".',
        hint: null,
      };
      const { service: exchangeService, supabase } = makeService({
        exchanges: [NEW_EXCHANGE, { data: null, error: boutGone }],
        ...scorableMatch(),
      });

      const refused = exchangeService.createExchange('m1', HIT_AGAIN);

      await expect(refused).rejects.toBeInstanceOf(BadRequestException);
      await expect(refused).rejects.toThrow(DATABASE_REFUSED_MESSAGE);
      expect(writesTo(supabase, 'exchanges')).toHaveLength(1);
    });

    it("a blip on the read of the bout's lock is a fault, before any write", async () => {
      quietFailedCalls();
      const { service: exchangeService, supabase } = makeService({
        exchanges: [NEW_EXCHANGE],
        matches: {
          data: null,
          error: FETCH_FAILED,
        },
      });

      await expect(
        exchangeService.createExchange('m1', HIT_AGAIN, { staffAccountId: 'staff-1' }),
      ).rejects.toEqual(new OwnWordsError('the read of matches: no code'));
      expect(selectsFor(supabase.from, 'matches')).toEqual([
        'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, side_order, locked_at',
      ]);
      expect(supabase.writes).toEqual([]);
    });

    it('rejects new exchange creation when event results are frozen', async () => {
      // Seeded with the replay probe only: a hit the server does not hold is
      // refused right after it, so any other read would throw on an
      // unconfigured table.
      const { service: exchangeService, supabase } = makeService(
        { exchanges: { rows: [] } },
        { frozen: true },
      );
      const frozen = new ConflictException({
        message: 'Event results are frozen',
        code: 'event_results_frozen',
      });
      mockFrozenResults.assertExchangeCreationAllowed.mockRejectedValueOnce(frozen);

      await expect(
        exchangeService.createExchange(
          'm1',
          {
            clientUuid: 'uuid-new',
            sequence: 2,
            type: 'clean',
            occurredAt: new Date().toISOString(),
            firstStrikerColor: 'red',
            firstStrikeValue: 1,
          },
          { userId: 'organizer-1' },
        ),
      ).rejects.toBe(frozen);
      expect(queriedTables(supabase.from)).toEqual(['exchanges']);
      expect(supabase.writes).toEqual([]);
      expect(mockScoring.recomputeMatchScore).not.toHaveBeenCalled();
    });
  });

  // The exchange row stores the referee's RAW button values; the materialized
  // red/blue_score_delta apply the bout's afterblow mode. Deductive
  // subtracts the afterblow from the attacker (defender nets 0).
  describe('createExchange — afterblow mode netting', () => {
    async function recordAfterblow(
      afterblowMode: 'full' | 'deductive',
      firstStrikerColor: 'red' | 'blue',
    ) {
      const { service: exchangeService, supabase } = makeService({
        exchanges: [NEW_EXCHANGE, { data: { id: 'ex-ab' }, error: null }],
        ...scorableMatch({
          match_rules: { ruleset_config: {}, scoring_config_json: { afterblowMode } },
        }),
      });

      await exchangeService.createExchange('m1', {
        clientUuid: 'uuid-ab',
        sequence: 3,
        type: 'afterblow',
        occurredAt: new Date().toISOString(),
        firstStrikerColor,
        firstStrikeValue: 2,
        afterblowValue: 1,
      });

      return writesTo(supabase, 'exchanges')[0]?.row as Record<string, number>;
    }

    it('deductive: stores raw 2/1 but nets attacker +1 / defender 0', async () => {
      const inserted = await recordAfterblow('deductive', 'red');
      // Raw button values preserved for blow-count stats.
      expect(inserted['first_strike_value']).toBe(2);
      expect(inserted['afterblow_value']).toBe(1);
      // Netted: attacker max(0, 2 - 1) = 1, defender 0.
      expect(inserted['red_score_delta']).toBe(1);
      expect(inserted['blue_score_delta']).toBe(0);
    });

    it('full: both fighters keep their points', async () => {
      const inserted = await recordAfterblow('full', 'blue');
      expect(inserted['first_strike_value']).toBe(2);
      expect(inserted['afterblow_value']).toBe(1);
      // blue struck first → blue +2, red (afterblow) +1.
      expect(inserted['blue_score_delta']).toBe(2);
      expect(inserted['red_score_delta']).toBe(1);
    });
  });

  // ── Void never deletes ────────────────────────────────────────────────────

  describe('voidExchange', () => {
    it('sets voided=true, never deletes the row', async () => {
      const exchange = { id: 'ex-1', match_id: 'm1', voided: false };
      const voidedExchange = { id: 'ex-1', match_id: 'm1', voided: true, voided_reason: 'test' };
      const { service: voidService, supabase } = makeService({
        exchanges: [
          { data: exchange, error: null },
          { data: voidedExchange, error: null },
        ],
        audit_log: { rows: [] },
      });

      const result = await voidService.voidExchange('ex-1', { reason: 'test' });

      expect((result as { voided: boolean }).voided).toBe(true);
      // A void is an UPDATE, and it names the exchange it hit. The old shape
      // recorded neither: `expect(chain.update).toHaveBeenCalled()` is satisfied
      // by voiding somebody else's exchange.
      const [written] = writesTo(supabase, 'exchanges');
      expect(written?.op).toBe('update');
      expect(written?.row).toMatchObject({ voided: true, voided_reason: 'test' });
      expect(scopedTo(written, 'id')).toBe('ex-1');
      // Score recomputed after void
      expect(mockScoring.recomputeMatchScore).toHaveBeenCalledWith('m1');
    });

    /**
     * Voiding an exchange changes a published score, so it belongs in the
     * record. Until 2026-08 only the FROZEN path wrote anything, leaving every
     * edit on a live event untraceable — and nothing here noticed, because the
     * private double answered the audit insert with the same canned null as
     * everything else. Delete the call and no test moved.
     */
    it('records the void in the audit log, naming the exchange', async () => {
      const exchange = { id: 'ex-1', match_id: 'm1', voided: false, sequence: 4 };
      const { service: voidService, supabase } = makeService({
        exchanges: [
          { data: exchange, error: null },
          { data: { ...exchange, voided: true }, error: null },
        ],
        audit_log: { rows: [] },
      });

      await voidService.voidExchange(
        'ex-1',
        { reason: 'wrong call' },
        { bypassFrozenReview: true },
      );

      const [audited] = writesTo(supabase, 'audit_log');
      expect(audited?.row).toMatchObject({
        action: 'exchange.voided',
        entity_type: 'exchange',
        entity_id: 'ex-1',
      });
    });

    it('throws BadRequestException when exchange is already voided', async () => {
      const { service: voidService } = makeService({
        exchanges: { rows: [{ id: 'ex-1', match_id: 'm1', voided: true }] },
      });

      await expect(voidService.voidExchange('ex-1', {})).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException for nonexistent exchange', async () => {
      const { service: voidService } = makeService({ exchanges: { rows: [] } });

      await expect(voidService.voidExchange('nonexistent', {})).rejects.toThrow(NotFoundException);
    });

    // The plan's call 8: the pad's remembered undo takes a 404 as a verdict and drops the undo
    // (`settle-undone.ts`). A blip on this read answered 404, so the hit stayed and the undo was
    // lost. A fault (a 500) keeps the undo, and the pad asks again.
    it('a blip on the read of the hit is a fault, never "not found"', async () => {
      quietFailedCalls();
      const { service: voidService, supabase } = makeService({
        exchanges: {
          data: null,
          error: FETCH_FAILED,
        },
      });

      await expect(
        voidService.voidExchange('ex-1', {}, { staffAccountId: 'staff-1' }),
      ).rejects.toEqual(new OwnWordsError('the read of exchanges: no code'));
      expect(selectsFor(supabase.from, 'exchanges')).toEqual(['id, match_id, voided, sequence']);
      expect(supabase.writes).toEqual([]);
    });

    it('creates a pending review request instead of voiding when event results are frozen', async () => {
      const exchange = { id: 'ex-1', match_id: 'm1', voided: false };
      const pending = { pendingReview: true, requestId: 'request-1', status: 'pending' };
      const { service: voidService, supabase } = makeService(
        {
          exchanges: { rows: [exchange] },
          // A caller with a context is lock-checked first, which reads `matches`.
          // The private double answered that with the exchange fixture.
          matches: { rows: [{ id: 'm1', locked_at: null }] },
        },
        { frozen: true },
      );
      mockFrozenResults.guardExchangeMutation.mockResolvedValueOnce(pending);

      const result = await voidService.voidExchange(
        'ex-1',
        { reason: 'wrong exchange' },
        { userId: 'organizer-1' },
      );

      expect(result).toEqual(pending);
      expect(mockFrozenResults.guardExchangeMutation).toHaveBeenCalledWith({
        exchange,
        requestType: 'void_exchange',
        reason: 'wrong exchange',
        userId: 'organizer-1',
      });
      expect(supabase.writes).toEqual([]);
      expect(mockScoring.recomputeMatchScore).not.toHaveBeenCalled();
    });
  });

  describe('revertVoidExchange', () => {
    it('a blip on the read of the hit is a fault, and a missing hit is still "not found"', async () => {
      quietFailedCalls();
      const blip = makeService({
        exchanges: {
          data: null,
          error: FETCH_FAILED,
        },
      });
      await expect(
        blip.service.revertVoidExchange('ex-1', { userId: 'organizer-1' }),
      ).rejects.toEqual(new OwnWordsError('the read of exchanges: no code'));
      expect(selectsFor(blip.supabase.from, 'exchanges')).toEqual([
        'id, match_id, voided, sequence, recorded_at',
      ]);

      const missing = makeService({ exchanges: { rows: [] } });
      await expect(
        missing.service.revertVoidExchange('ex-1', { userId: 'organizer-1' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('creates a pending review request instead of reverting when event results are frozen', async () => {
      const exchange = { id: 'ex-1', match_id: 'm1', voided: true };
      const pending = { pendingReview: true, requestId: 'request-1', status: 'pending' };
      const { service: revertService, supabase } = makeService(
        {
          exchanges: { rows: [exchange] },
          matches: { rows: [{ id: 'm1', locked_at: null }] },
          match_events: { rows: [] },
        },
        { frozen: true },
      );
      mockFrozenResults.guardExchangeMutation.mockResolvedValueOnce(pending);

      const result = await revertService.revertVoidExchange('ex-1', { userId: 'organizer-1' });

      expect(result).toEqual(pending);
      expect(mockFrozenResults.guardExchangeMutation).toHaveBeenCalledWith({
        exchange,
        requestType: 'revert_void_exchange',
        reason: null,
        userId: 'organizer-1',
      });
      expect(supabase.writes).toEqual([]);
      expect(mockScoring.recomputeMatchScore).not.toHaveBeenCalled();
    });
  });

  // ── Score recomputation ───────────────────────────────────────────────────

  describe('approveFrozenExchangeEdit', () => {
    it('applies approved void requests without creating another frozen review request', async () => {
      const exchange = { id: 'ex-1', match_id: 'm1', voided: false };
      const { service: approveService } = makeService(
        {
          exchanges: [
            { data: exchange, error: null },
            { data: { ...exchange, voided: true }, error: null },
          ],
          audit_log: { rows: [] },
        },
        { frozen: true },
      );

      await approveService.approveFrozenExchangeEdit(
        {
          id: 'request-1',
          exchange_id: 'ex-1',
          request_type: 'void_exchange',
          reason: 'approved correction',
        },
        'super-1',
      );

      expect(mockFrozenResults.guardExchangeMutation).not.toHaveBeenCalled();
      expect(mockScoring.recomputeMatchScore).toHaveBeenCalledWith('m1');
    });
  });

  describe('score recomputation', () => {
    it('recomputeMatchScore is called after every new exchange insert', async () => {
      const { service: exchangeService } = makeService({
        exchanges: [NEW_EXCHANGE, { data: { id: 'ex-1' }, error: null }],
        matches: {
          rows: [
            {
              id: 'match-1',
              ...BOTH_FIGHTERS,
              current_round: 1,
              awaiting_round_advance: false,
              match_rules: { ruleset_config: {} },
            },
          ],
        },
      });

      await exchangeService.createExchange('match-1', {
        clientUuid: 'fresh-uuid',
        sequence: 1,
        type: 'double',
        occurredAt: new Date().toISOString(),
      });

      expect(mockScoring.recomputeMatchScore).toHaveBeenCalledOnce();
      expect(mockScoring.recomputeMatchScore).toHaveBeenCalledWith('match-1', undefined);
    });
  });

  // The scoring pad sends the match-clock position (accumulated active
  // ms) with every exchange so the timeline can render match-clock time
  // instead of wall-clock. The value must land on exchanges.clock_time_ms.
  describe('createExchange — clock time', () => {
    it('persists clock_time_ms from dto.clockTimeMs on the inserted row', async () => {
      const { service: exchangeService, supabase } = makeService({
        exchanges: [NEW_EXCHANGE, { data: { id: 'ex-1' }, error: null }],
        matches: {
          rows: [
            {
              id: 'match-1',
              ...BOTH_FIGHTERS,
              current_round: 1,
              awaiting_round_advance: false,
              match_rules: { ruleset_config: {} },
            },
          ],
        },
      });

      await exchangeService.createExchange('match-1', {
        clientUuid: 'uuid-clock',
        sequence: 1,
        type: 'clean',
        firstStrikerColor: 'red',
        firstStrikeValue: 2,
        occurredAt: new Date().toISOString(),
        clockTimeMs: 90_000,
      });

      expect(writesTo(supabase, 'exchanges')[0]?.row).toMatchObject({ clock_time_ms: 90_000 });
    });
  });

  // Best-of-N: a new exchange is stamped with the match's current open round,
  // and scoring is blocked between rounds (while awaiting_round_advance).
  describe('createExchange — best-of rounds', () => {
    it('stamps round_number from the match current_round on the inserted row', async () => {
      const { service: exchangeService, supabase } = makeService({
        exchanges: [NEW_EXCHANGE, { data: { id: 'ex-r3' }, error: null }],
        matches: {
          rows: [
            {
              id: 'match-1',
              ...BOTH_FIGHTERS,
              current_round: 3,
              awaiting_round_advance: false,
              match_rules: { ruleset_config: {} },
            },
          ],
        },
      });

      await exchangeService.createExchange('match-1', {
        clientUuid: 'uuid-r3',
        sequence: 1,
        type: 'clean',
        firstStrikerColor: 'red',
        firstStrikeValue: 1,
        occurredAt: new Date().toISOString(),
      });

      expect(writesTo(supabase, 'exchanges')[0]?.row).toMatchObject({ round_number: 3 });
    });

    it('rejects scoring while a round is awaiting advance', async () => {
      const { service: exchangeService, supabase } = makeService({
        exchanges: { rows: [] },
        matches: {
          rows: [
            { id: 'match-1', ...BOTH_FIGHTERS, current_round: 2, awaiting_round_advance: true },
          ],
        },
      });

      const refused = exchangeService.createExchange('match-1', {
        clientUuid: 'uuid-blocked',
        sequence: 1,
        type: 'clean',
        firstStrikerColor: 'red',
        firstStrikeValue: 1,
        occurredAt: new Date().toISOString(),
      });

      await expect(refused).rejects.toThrow(BadRequestException);
      // The code: a pad holds the hit and says why in its own words.
      await expect(refused).rejects.toMatchObject({
        response: {
          message: 'Round ended — advance to the next round before scoring',
          code: 'round_awaits_advance',
        },
      });
      expect(supabase.writes).toEqual([]);
      expect(mockScoring.recomputeMatchScore).not.toHaveBeenCalled();
    });
  });

  describe('scheduleMatch', () => {
    /**
     * Placing a bout is `MatchPlacementService`'s job now — the Lice check, the
     * occupancy refusal, the write and the alert refresh all live there, and
     * `match-placement.service.test.ts` owns their behaviour. What this route
     * still owns is the Event it hands over, the batch it builds, and reading
     * the row back for the grid.
     */
    const seed = (): Record<string, TableSeed> => ({
      matches: {
        rows: [
          { id: 'match-1', lice_id: null, scheduled_at: null, status: 'scheduled', ...IN_EVENT_1 },
        ],
      },
      lices: { rows: LICES },
    });

    it('hands the placement owner one row: the bout, its piste and its time', async () => {
      const { service: scheduleService, placement } = makeService(seed());

      await scheduleService.scheduleMatch('match-1', 'lice-1', '2026-05-02T10:30:00.000Z');

      expect(placement.placeMatches).toHaveBeenCalledWith('event-1', [
        {
          matchId: 'match-1',
          liceId: 'lice-1',
          scheduledAt: '2026-05-02T10:30:00.000Z',
          pinned: true,
        },
      ]);
    });

    it('clears a piste through the same door rather than writing directly', async () => {
      const { service: scheduleService, placement, supabase } = makeService(seed());

      await scheduleService.scheduleMatch('match-1', null, null);

      expect(placement.placeMatches).toHaveBeenCalledWith('event-1', [
        // The database unpins a bout with no place (0355).
        { matchId: 'match-1', liceId: null, scheduledAt: null, pinned: true },
      ]);
      // The route itself writes nothing at all any more.
      expect(supabase.writes).toEqual([]);
    });

    it('reads the row back for the grid after the placement lands', async () => {
      const { service: scheduleService, supabase } = makeService(seed());

      await expect(
        scheduleService.scheduleMatch('match-1', 'lice-1', '2026-05-02T10:30:00.000Z'),
      ).resolves.toMatchObject({ id: 'match-1' });
      expect(selectsFor(supabase.from, 'matches')).toContain('*');
    });

    it('does not read the row back when the placement refuses', async () => {
      const { service: scheduleService, placement, supabase } = makeService(seed());
      placement.placeMatches.mockRejectedValueOnce(new ConflictException('busy'));

      await expect(
        scheduleService.scheduleMatch('match-1', 'lice-1', '2026-05-02T10:30:00.000Z'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(supabase.writes).toEqual([]);
      expect(selectsFor(supabase.from, 'matches')).not.toContain('*');
    });

    it("resolves the Match's own Event before handing it over", async () => {
      // The double returns the seeded embed whatever the projection names, so
      // the path to the Match's Event is only proved by the string sent.
      const { service: scheduleService, supabase } = makeService(seed());

      await scheduleService.scheduleMatch('match-1', 'lice-1', '2026-05-02T10:30:00.000Z');

      expect(selectsFor(supabase.from, 'matches')).toContain(
        'id, phases!inner(tournaments!inner(event_id))',
      );
    });
  });

  // Slice 6 of the schedule overhaul: clear every match of a pool on a
  // given day. Backs the "Clear pool" action on the schedule grid.
  describe('clearPoolScheduleForDay', () => {
    /**
     * The day window is resolved in the EVENT's timezone, so the service reads
     * `pools` before it writes `matches`. Pools carry no event id of their own —
     * the chain is pool → phase → tournament → event — so the embed rides on the
     * seeded row.
     */
    const poolDay = (
      timezone: string,
      matches: Array<Record<string, unknown>>,
    ): Record<string, TableSeed> => ({
      pools: { rows: [{ id: 'pool-1', phases: { tournaments: { events: { timezone } } } }] },
      matches: { rows: matches },
    });

    const bout = (id: string, scheduledAt: string) => ({
      id,
      status: 'scheduled',
      pool_id: 'pool-1',
      lice_id: 'lice-1',
      scheduled_at: scheduledAt,
    });

    /**
     * Asserted as the SET of bouts the window caught, not as the arguments the
     * service handed `.gte()`. The old shape read `gte.mock.calls[0][1]`, which
     * says the code asked for a boundary and nothing about which fights that
     * boundary actually erases — the only thing the operator sees.
     */
    it('nulls lice_id + scheduled_at on every pool match scheduled on the given day', async () => {
      const { service: clearService, supabase } = makeService(
        poolDay('UTC', [
          bout('day-before', '2026-05-01T23:59:00.000Z'),
          bout('match-1', '2026-05-02T09:00:00.000Z'),
          bout('match-2', '2026-05-02T18:00:00.000Z'),
          bout('day-after', '2026-05-03T00:00:00.000Z'),
        ]),
      );

      await clearService.clearPoolScheduleForDay('pool-1', '2026-05-02');

      const [cleared] = writesTo(supabase, 'matches');
      expect(cleared?.row).toMatchObject({ lice_id: null, scheduled_at: null });
      expect(scopedTo(cleared, 'pool_id')).toBe('pool-1');
      // A bout that has started keeps its place.
      expect(cleared?.filters).toContainEqual({
        method: 'in',
        args: ['status', ['scheduled', 'voided']],
      });
      // Clearing a time IS a reschedule. This route told the queue nothing at
      // all until 2026-08-15, so every fight it wiped kept its "starting soon".
      // The two bouts outside the window must survive — the one sitting exactly
      // on the next local midnight is out, because the window is half-open.
      expect(mockMatchAlerts.refresh).toHaveBeenCalledWith(['match-1', 'match-2']);
    });

    /**
     * The window is the event's day, not the UTC day. Los Angeles rather than
     * Paris on purpose: the suite already runs under UTC and Europe/Paris, and
     * neither can see this — UTC is the old behaviour, and Paris shifts the
     * boundary by an hour or two into the small hours where no fixture lives. A
     * negative offset moves it into the middle of the competition day, which is
     * where a real event would have met it.
     */
    it('measures the day on the event clock, not in UTC', async () => {
      // 2026-05-02 00:00 in Los Angeles (PDT, UTC-7) is 07:00Z the same day, and
      // the next local midnight is 07:00Z on the 3rd. `previous-evening` is
      // 22:00 on the 1st in Los Angeles but falls inside 2026-05-02 in UTC, so
      // the old window wiped it while sparing that morning's real bouts.
      //
      // `next-local-day` sits past the upper boundary on purpose. Without a bout
      // out there this test cannot see the upper bound go missing at all — which
      // it could when the assertion was on `.gte()` and `.lt()`'s arguments.
      const { service: clearService } = makeService(
        poolDay('America/Los_Angeles', [
          bout('previous-evening', '2026-05-02T05:00:00.000Z'),
          bout('local-morning', '2026-05-02T16:00:00.000Z'),
          bout('next-local-day', '2026-05-03T08:00:00.000Z'),
        ]),
      );

      await clearService.clearPoolScheduleForDay('pool-1', '2026-05-02');

      expect(mockMatchAlerts.refresh).toHaveBeenCalledWith(['local-morning']);
    });

    /**
     * A local day is 23 or 25 hours twice a year. An `end = start + 24h` range
     * would clear an hour too little or too much on those two days, so each
     * boundary resolves independently.
     */
    it('spans exactly one local day across a DST change', async () => {
      // Europe/Paris springs forward on 2026-03-29, so that local day runs
      // 2026-03-28T23:00Z → 2026-03-29T22:00Z, which is 23 hours. A `start + 24h`
      // range would run to 23:00Z and take `next-day` with it — 00:30 on the
      // 30th in Paris, and part of the following day's schedule.
      const { service: clearService } = makeService(
        poolDay('Europe/Paris', [
          bout('last-bout', '2026-03-29T21:30:00.000Z'),
          bout('next-day', '2026-03-29T22:30:00.000Z'),
        ]),
      );

      await clearService.clearPoolScheduleForDay('pool-1', '2026-03-29');

      expect(mockMatchAlerts.refresh).toHaveBeenCalledWith(['last-bout']);
    });
  });

  // ── Gross slowdown guard ──────────────────────────────────────────────────

  describe('createExchange — gross slowdown guard', () => {
    // CI: up to 974 ms on passing runs, 2103 ms at worst, nearly all of it the double's `vi.fn` calls.
    // Operator, 2026-12-01: the limit is 2.5 s, and no Event ever reaches 50 hits a second.
    it('takes 50 hits at once in under 2.5 seconds (mocked DB)', async () => {
      const N = 50;
      // Concurrency rules out a queue: fifty overlapping calls consume it in no
      // fixed order. It also rules out `{ rows: [] }` — the insert ends
      // `.select('*').single()`, and single() over zero rows is a real PGRST116,
      // which `isUniqueViolation` does not match, so every insert would throw.
      //
      // CANNED is the right shape here and says so: the idempotency read misses,
      // the round-state read leaves current_round at its default, and the insert
      // resolves without error. Routed by table all the same, so the two reads
      // can no longer be confused for one another.
      const { service: exchangeService } = makeService({
        exchanges: { data: null, error: null },
        matches: {
          data: { id: 'match-1', ...BOTH_FIGHTERS, match_rules: { ruleset_config: {} } },
          error: null,
        },
      });

      const start = Date.now();
      const promises = Array.from({ length: N }, (_, i) =>
        exchangeService.createExchange('match-1', {
          clientUuid: `uuid-${i}`,
          sequence: i + 1,
          type: 'clean',
          occurredAt: new Date().toISOString(),
          firstStrikerColor: i % 2 === 0 ? 'red' : 'blue',
          firstStrikeValue: 1,
        }),
      );

      await Promise.all(promises);
      const elapsed = Date.now() - start;

      expect(elapsed).toBeLessThan(2500);
      expect(mockScoring.recomputeMatchScore).toHaveBeenCalledTimes(N);
    });
  });

  describe('match correction operations', () => {
    /**
     * Everything `resetMatch` touches: the lock read, the un-completion status
     * read, the two bulk voids, the event probe and insert, and the final write.
     *
     * `matches` is read three times and written once, all from one seeded row —
     * `.eq('id', 'match-1')` leaves exactly one survivor, which is what the
     * final `.select('*').single()` needs.
     */
    const resettableMatch = (over: Record<string, unknown> = {}): Record<string, TableSeed> => ({
      matches: {
        rows: [
          {
            id: 'match-1',
            locked_at: null,
            status: 'scheduled',
            // The bout's Tournament was re-pinned since the bout was fought.
            phases: {
              tournament_id: 't-1',
              tournaments: {
                ruleset_code: 'Generic_PointsCap',
                ruleset_version: '1',
                ruleset_content_hash: 'hash-now',
              },
            },
            ...over,
          },
        ],
      },
      exchanges: { rows: [] },
      match_penalties: { rows: [] },
      match_protests: { rows: [] },
      match_lineups: { rows: [] },
      match_events: { rows: [] },
    });

    it('resetMatch requires the exact confirmation phrase', async () => {
      // Seeded with nothing: the refusal is on the phrase, before any query.
      const { service: resetService, supabase } = makeService({});

      await expect(
        resetService.resetMatch('match-1', { confirmation: 'reset', reason: 'test' }),
      ).rejects.toThrow(BadRequestException);
      expect(supabase.from).not.toHaveBeenCalled();
    });

    /**
     * The bout that lies about how it ended.
     *
     * Nothing on the way back IN clears `end_reason`: the clock's `end` writes
     * status + ended_at + the durations and never touches it, and scoring writes
     * it only inside `justCompleted`. So a match reset after a double cap and
     * then re-fought to a clock end is `completed` with `end_reason` still
     * reading 'max_doubles' — and that value is not decoration.
     * `swiss-standings.service.ts` maps it to ['loss','loss'] and the HEMA
     * Ratings submission documents the same meaning, so BOTH fighters lose a
     * bout one of them just won, in the export that leaves the platform.
     *
     * Asserted on the recorded write rather than through a replay because the
     * reason has to be gone at the moment of the reset — a later re-completion
     * is exactly what does NOT repair it.
     */
    it('resetMatch clears the previous fight end reason and durations', async () => {
      const { service: resetService, supabase } = makeService(resettableMatch());

      await resetService.resetMatch('match-1', {
        confirmation: 'RESET MATCH',
        reason: 'replay the bout',
      });

      const [reset] = writesTo(supabase, 'matches');
      expect(reset?.row).toMatchObject({
        status: 'scheduled',
        end_reason: null,
        duration_active_ms: null,
        duration_total_ms: null,
        winner_registration_id: null,
        started_at: null,
        ended_at: null,
      });
      // Which bout. The old assertion could not say, so resetting the wrong one
      // satisfied it.
      expect(scopedTo(reset, 'id')).toBe('match-1');
    });

    it("resetMatch gives the bout its Tournament's ruleset of now: it is fought again under it", async () => {
      // Fought under TF_v1, then the Tournament was re-pinned. A bout that is
      // not started takes the Tournament's ruleset (operator, 2026-10-11).
      const { service: resetService, supabase } = makeService(resettableMatch());
      const stamp = supabase.rpc.getMockImplementation()!;
      const boutWritesAtStamp: number[] = [];
      supabase.rpc.mockImplementation((name, args) => {
        boutWritesAtStamp.push(writesTo(supabase, 'matches').length);
        return stamp(name, args);
      });

      await resetService.resetMatch('match-1', { confirmation: 'RESET MATCH', reason: 'replay' });

      // Asked again once the bout is written: a change of the rules between the read and the
      // write left it on the older copy (R3).
      expect(boutWritesAtStamp).toEqual([0, 1]);
      expect(supabase.rpc.mock.calls.map(([, args]) => args)).toEqual([
        { p_tournament_id: 't-1' },
        { p_tournament_id: 't-1' },
      ]);
      // The copy of the Tournament's rules of now, and no earlier copy kept.
      const written = writesTo(supabase, 'matches')[0]?.row;
      expect(written).toMatchObject({
        status: 'scheduled',
        match_rules_id: rulesOf('t-1'),
        earlier_rules_ids: [],
      });
      // The engine lives in the copy only (0232): the bout row has no column for it.
      expect(written).not.toHaveProperty('ruleset_code');
      expect(written).not.toHaveProperty('ruleset_version');
      expect(written).not.toHaveProperty('ruleset_content_hash');
      expect(selectsFor(supabase.from, 'matches')).toContain('phases(tournament_id)');
      // The id is all the bout takes: the copy itself is not read.
      expect(selectsFor(supabase.from, 'match_rules')).toEqual([]);
    });

    it('resetMatch writes nothing when the ruleset of the bout cannot be read', async () => {
      // Not "no ruleset": that would put the bout on TF_v1.
      const { service: resetService, supabase } = makeService(resettableMatch({ phases: null }));

      await expect(
        resetService.resetMatch('match-1', { confirmation: 'RESET MATCH', reason: 'replay' }),
      ).rejects.toThrow('The ruleset of bout match-1 was not read: no Tournament');
      expect(supabase.writes).toEqual([]);
    });

    /**
     * The two bulk voids are scoped to this bout and nothing else. Unscoped,
     * they void every exchange and every penalty in the database — and the
     * canned double recorded only that a write happened, so that was invisible.
     */
    it('resetMatch voids only this bout exchanges and penalties', async () => {
      const { service: resetService, supabase } = makeService(resettableMatch());

      await resetService.resetMatch('match-1', {
        confirmation: 'RESET MATCH',
        reason: 'replay the bout',
      });

      expect(scopedTo(writesTo(supabase, 'exchanges')[0], 'match_id')).toBe('match-1');
      expect(scopedTo(writesTo(supabase, 'match_penalties')[0], 'match_id')).toBe('match-1');
    });

    /** A reset Match starts at zero protests (the protest counter's design, call 3), nobody on. */
    it.each(['match_protests', 'match_lineups'])('a reset voids the live %s', async (table) => {
      const { service: resetService, supabase } = makeService(resettableMatch());

      await resetService.resetMatch('match-1', {
        confirmation: 'RESET MATCH',
        reason: 'replay the bout',
      });

      const [write] = writesTo(supabase, table);
      expect(write?.row).toEqual({ voided: true, voided_reason: 'replay the bout' });
      expect(scopedTo(write, 'match_id')).toBe('match-1');
      expect(scopedTo(write, 'voided')).toBe(false);
    });

    /**
     * A reset that leaves the bout locked has not reset anything an operator can
     * act on. Nothing else clears the lock: MatchAutoLockService only ever adds
     * one, and its group gate needs every match in the group completed or voided
     * — which a freshly reset one is not — so it never looks at the group again.
     * The reset is already refused unless the actor may override the lock, so
     * clearing it here needs no authority the call did not already have.
     */
    it('resetMatch clears the lock, so the bout can actually be scored again', async () => {
      const { service: resetService, supabase } = makeService(
        resettableMatch({ locked_at: '2026-08-12T09:00:00.000Z' }),
      );

      await resetService.resetMatch(
        'match-1',
        { confirmation: 'RESET MATCH', reason: 'replay the bout' },
        { userId: 'organiser-1', canOverrideLocked: true },
      );

      expect(writesTo(supabase, 'matches')[0]?.row).toMatchObject({
        locked_at: null,
        locked_by_user_id: null,
        locked_by_staff_account_id: null,
        lock_source: null,
        lock_reason: null,
      });
    });

    it('resetMatch fails loudly when the reset_match event cannot be written', async () => {
      // That event is the only thing returning the derived clock to `idle`.
      // Swallowed, it leaves a bout that reads `scheduled` to every list and
      // `ended` to the pad — and `VALID_TRANSITIONS.ended` is `['reopen']`, so
      // it cannot be started.
      //
      // A seeded table cannot carry an error, so this one table stays a queue:
      // the sequence probe succeeds, the insert is what fails.
      const { service: resetService } = makeService({
        ...resettableMatch(),
        match_events: [
          { data: null, error: null },
          { data: null, error: { message: 'sequence conflict' } },
        ],
      });

      quietFailedCalls();
      await expect(
        resetService.resetMatch('match-1', { confirmation: 'RESET MATCH', reason: 'replay' }),
      ).rejects.toEqual(new OwnWordsError('the write of match_events: no code'));
    });

    it('swapFighterSide toggles visual side order only', async () => {
      const { service: swapService, supabase } = makeService({
        // Read then written, and the caller returns the row the write handed
        // back: the lock read first, the flipped row second.
        matches: [
          { data: { id: 'match-1', side_order: 'red_left', locked_at: null }, error: null },
          { data: { id: 'match-1', side_order: 'blue_left' }, error: null },
        ],
      });

      const result = await swapService.swapFighterSide('match-1');

      const [flipped] = writesTo(supabase, 'matches');
      expect(flipped?.row).toEqual({ side_order: 'blue_left', updated_at: expect.any(String) });
      expect(scopedTo(flipped, 'id')).toBe('match-1');
      expect(result).toEqual({ id: 'match-1', side_order: 'blue_left' });
      expect(mockScoring.recomputeMatchScore).not.toHaveBeenCalled();
    });

    it('locked matches reject staff correction operations', async () => {
      const { service: voidService, supabase } = makeService({
        exchanges: { rows: [{ id: 'ex-1', match_id: 'match-1', voided: false }] },
        matches: { rows: [{ id: 'match-1', locked_at: '2026-05-05T12:00:00.000Z' }] },
      });

      await expect(
        voidService.voidExchange('ex-1', {}, { staffAccountId: 'staff-1' }),
      ).rejects.toThrow(BadRequestException);
      expect(supabase.writes).toEqual([]);
    });
  });

  describe('createMatch — its Lice is one of its Event', () => {
    /** The phase's Event decides; the decoy phase belongs to another Event. */
    const seed = (): Record<string, TableSeed> => ({
      phases: {
        rows: [
          {
            id: 'phase-elsewhere',
            tournament_id: 't-2',
            tournaments: { event_id: 'event-2', ruleset_code: 'TF_v1' },
          },
          {
            id: 'phase-1',
            tournament_id: 't-1',
            tournaments: {
              event_id: 'event-1',
              entrant_kind: 'individual',
              ruleset_code: 'Generic_PointsCap',
              ruleset_version: '1',
              ruleset_content_hash: 'hash-1',
            },
          },
        ],
      },
      lices: { rows: LICES },
      matches: { rows: [{ id: 'new-match' }] },
    });
    const dto = (liceId: string) =>
      ({ phaseId: 'phase-1', liceId, redRegistrationId: 'r', blueRegistrationId: 'b' }) as never;

    it("asks the placement owner first, naming the phase's Event", async () => {
      const { service, supabase, placement } = makeService(seed());

      await service.createMatch(dto('lice-1'));

      expect(placement.placeMatches).toHaveBeenCalledWith(
        'event-1',
        [
          {
            matchId: null,
            liceId: 'lice-1',
            scheduledAt: null,
            phaseId: 'phase-1',
          },
        ],
        { checkOnly: true },
      );
      expect(writesTo(supabase, 'matches')[0]?.row).toMatchObject({ lice_id: 'lice-1' });
      expect(selectsFor(supabase.from, 'phases')).toEqual([
        // Its Tournament's kind: a team Tournament is refused first (call 8).
        'id, type, round, drawn_at, tournaments!inner(entrant_kind), pools(id)',
        'id, tournaments!inner(event_id)',
        // The Tournament whose rules are stamped on the bout.
        'tournament_id',
        // After the insert: the Tournament whose ruleset in force the bout takes (R3).
        'tournament_id',
      ]);
      // The bout takes the copy's id: the copy itself is not read.
      expect(selectsFor(supabase.from, 'match_rules')).toEqual([]);
    });

    it("stamps the new bout with its own Tournament's ruleset, as a generated bout", async () => {
      // This door stamped TF_v1 on every bout: a bout made by hand in a
      // points-cap Tournament was scored with the wrong engine (operator,
      // 2026-10-11). The route takes no ruleset from the caller any more.
      const { service, supabase } = makeService(seed());

      await service.createMatch(dto('lice-1'));

      const written = writesTo(supabase, 'matches')[0]?.row;
      expect(written).toMatchObject({ match_rules_id: rulesOf('t-1') });
      // The engine lives in the copy only (0232): the bout row has no column for it.
      expect(written).not.toHaveProperty('ruleset_code');
      expect(written).not.toHaveProperty('ruleset_version');
      expect(written).not.toHaveProperty('ruleset_content_hash');
    });

    it('inserts nothing when the placement owner refuses', async () => {
      // New behaviour. This door wrote `lice_id` and `scheduled_at` with no
      // occupancy check at all, so a bout could be created straight onto a
      // busy strip.
      const { service, supabase, placement } = makeService(seed());
      placement.placeMatches.mockRejectedValueOnce(new ConflictException('busy'));

      await expect(service.createMatch(dto('lice-1'))).rejects.toBeInstanceOf(ConflictException);
      expect(supabase.writes).toEqual([]);
    });

    it('asks even when the new Match carries no time', async () => {
      // `CreateMatchDto.scheduledAt` is optional, so this is the common case.
      // The batch still has to reach the placement owner, or the Lice check
      // does not run at all.
      const { service, placement } = makeService(seed());

      await service.createMatch(dto('lice-1'));

      expect(placement.placeMatches).toHaveBeenCalledWith(
        'event-1',
        [{ matchId: null, liceId: 'lice-1', scheduledAt: null, phaseId: 'phase-1' }],
        { checkOnly: true },
      );
    });

    it('asks nothing when the new Match names no piste', async () => {
      const { service, placement } = makeService(seed());

      await service.createMatch({
        phaseId: 'phase-1',
        redRegistrationId: 'r',
        blueRegistrationId: 'b',
      } as never);

      expect(placement.placeMatches).not.toHaveBeenCalled();
    });
  });

  // ── Slice D ──────────────────────────────────────────────────────────────
  // Per-match referee assignment goes through `referee_assignments` with
  // scope_type='match' (vs. the legacy single matches.referee_id field,
  // which no API route writes any more). The setter
  // always deletes the existing row for (match_id, role) and then either
  // stops (refereeId=null) or inserts the new row.
  /**
   * PATCH /matches/:id moves one fight between pistes without touching its
   * time. The queued alert names the piste as well as the minute, and freezes
   * both at enqueue — so this write left the alert arriving exactly on time and
   * naming a piste the fight had left. That is why it was never noticed.
   */
  describe('update — a piste change is an alert change', () => {
    it("refuses another Event's Lice, and writes nothing", async () => {
      const { service: updateService, supabase } = makeService({
        matches: { rows: [{ id: 'match-1', ...IN_EVENT_1 }] },
        lices: { rows: LICES },
      });

      await expect(
        updateService.update('match-1', { liceId: 'lice-elsewhere' } as never),
      ).rejects.toThrow('Every Lice must belong to this event');
      expect(supabase.writes).toEqual([]);
    });

    it('re-queues the alert when the piste moves', async () => {
      const { service: updateService, supabase } = makeService({
        matches: { rows: [{ id: 'match-1', ...IN_EVENT_1 }] },
        lices: { rows: LICES },
      });

      await updateService.update('match-1', { liceId: 'lice-9' } as never);

      expect(writesTo(supabase, 'matches')[0]?.row).toMatchObject({ lice_id: 'lice-9' });
      expect(mockMatchAlerts.refresh).toHaveBeenCalledWith(['match-1']);
    });
  });
});
