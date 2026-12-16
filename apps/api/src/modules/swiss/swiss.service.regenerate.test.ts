import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  queriedTables,
  writesTo,
  type ChainResult,
} from '../../common/testing/supabase-chain';
import type { SupabaseService } from '../supabase/supabase.service';
import type { FighterStatusService } from '../matches/fighter-status.service';
import type { SwissPairingService } from './swiss-pairing.service';
import type { SwissSeedingService } from './swiss-seeding.service';
import type { GenerateSwissDto } from './dto/swiss.dto';
import { SwissService } from './swiss.service';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';

/** Swiss, then single elimination: the format a Swiss phase needs (S3). */
const SWISS_SINGLE = withCard(DEFAULT_FORMAT, 'swiss-single');

/**
 * The force-regenerate guard.
 *
 * `clearExistingPhase` follows only the kind read in `generateSwiss`, so these reach
 * it without configuring the rest of the generation path — the collaborators are
 * never touched before the refusal.
 */
const as = (supabase: { service: unknown }): SupabaseService =>
  supabase as unknown as SupabaseService;

const unusedCollaborators = () =>
  [{} as SwissPairingService, {} as SwissSeedingService, {} as FighterStatusService] as const;

const dto = {} as GenerateSwissDto;

const NO_ANSWER: ChainResult = {
  data: null,
  error: { code: '', message: 'TypeError: fetch failed' },
};
const SWISS_1: ChainResult = { data: { id: 'swiss-1' }, error: null };

/**
 * A Swiss phase on t1, beside the two rows the phase lookup could wrongly
 * take: this tournament's POOL phase, and another tournament's Swiss phase.
 *
 * Finding either instead means the existing phase goes unnoticed, and a
 * regeneration that should have been refused silently creates a second one.
 */
const withExistingPhase = (matches: unknown[]) =>
  mockSupabase({
    phases: {
      rows: [
        { id: 'swiss-1', tournament_id: 't1', type: 'swiss' },
        { id: 'pool-1', tournament_id: 't1', type: 'pool' },
        { id: 'swiss-9', tournament_id: 't9', type: 'swiss' },
      ],
    },
    matches: { data: matches, error: null },
    // An individual Tournament: Swiss refuses a team one first (team-tournament-refusals.test.ts).
    tournaments: { rows: [{ id: 't1', entrant_kind: 'individual', format_json: SWISS_SINGLE }] },
  });

describe('SwissService.generateSwiss — regenerating over an existing phase', () => {
  it('refuses without force even when nothing has been fought', async () => {
    const supabase = withExistingPhase([]);
    const service = new SwissService(as(supabase), ...unusedCollaborators());

    await expect(service.generateSwiss('t1', dto, false)).rejects.toBeInstanceOf(ConflictException);
    // Never asks about matches — the force check refuses first.
    expect(queriedTables(supabase.from)).toEqual(['tournaments', 'phases']);
  });

  it('refuses with force when a bout is under way', async () => {
    const supabase = withExistingPhase([{ id: 'm1' }]);
    const service = new SwissService(as(supabase), ...unusedCollaborators());

    await expect(service.generateSwiss('t1', dto, true)).rejects.toThrow(/bout under way/);
    expect(queriedTables(supabase.from)).toEqual(['tournaments', 'phases', 'matches']);
  });

  /**
   * `.neq('status','scheduled')` counted VOIDED as under way, so a phase whose
   * only activity had already been undone could not be regenerated at all —
   * voided is the one status that is neither scheduled nor in play.
   *
   * Seeded as `rows` so the filter narrows the fixture and the refusal becomes
   * observable. `phases` stays canned: the query ends in `.maybeSingle()` and
   * the fixture is a bare object, which is not a row set.
   */
  const withFoughtStatuses = (matches: Record<string, unknown>[]) =>
    mockSupabase({
      phases: { rows: [{ id: 'swiss-1', tournament_id: 't1', type: 'swiss' }] },
      // A bout of ANOTHER phase, already completed. The probe must not see it:
      // it would report this phase as under way and refuse a regeneration that
      // nothing in this phase blocks.
      matches: { rows: [...matches, { id: 'm-other', phase_id: 'other-1', status: 'completed' }] },
      tournaments: { rows: [{ id: 't1', entrant_kind: 'individual', format_json: SWISS_SINGLE }] },
    });

  it('still refuses when a voided bout sits beside a fought one', async () => {
    const supabase = withFoughtStatuses([
      { id: 'm1', phase_id: 'swiss-1', status: 'voided' },
      { id: 'm2', phase_id: 'swiss-1', status: 'completed' },
    ]);
    const service = new SwissService(as(supabase), ...unusedCollaborators());

    await expect(service.generateSwiss('t1', dto, true)).rejects.toThrow(/bout under way/);
  });

  it('lets the guard go when the only activity was voided', async () => {
    // Two halves, because a successful regeneration is out of reach here: past
    // the guard the run deletes and inserts across swiss_entrants and
    // swiss_rounds, and the collaborators are `{}` stubs — the file's own header
    // says these tests reach the refusal "without configuring the rest of the
    // generation path". So: the refusal is absent, AND the run carried on past
    // `matches`. Either alone proves little; together they say the guard let go.
    const supabase = withFoughtStatuses([{ id: 'm1', phase_id: 'swiss-1', status: 'voided' }]);
    const service = new SwissService(as(supabase), ...unusedCollaborators());

    const failure = await service.generateSwiss('t1', dto, true).catch((error: unknown) => error);

    expect(String((failure as Error)?.message)).not.toMatch(/bout under way/);
    expect(queriedTables(supabase.from).length).toBeGreaterThan(3);
  });

  // Ruling 1162: round 3 is under way and Regenerate is pressed by mistake; the read meets a blip.
  it.each([
    ['the phase', 'phases', [NO_ANSWER], 'the read of phases: no code'],
    ['its bouts', 'matches', [NO_ANSWER], 'the read of matches: no code'],
    ['the delete', 'phases', [SWISS_1, NO_ANSWER], 'the write of phases: no code'],
  ])('a failed call on %s is a fault, and nothing goes on', async (what, table, answers, words) => {
    quietFailedCalls();
    const supabase = mockSupabase({
      phases: { rows: [{ id: 'swiss-1', tournament_id: 't1', type: 'swiss' }] },
      matches: { rows: [] },
      tournaments: { rows: [{ id: 't1', entrant_kind: 'individual', format_json: SWISS_SINGLE }] },
      [table]: answers,
    });
    const service = new SwissService(as(supabase), ...unusedCollaborators());

    await expect(service.generateSwiss('t1', dto, true)).rejects.toEqual(new OwnWordsError(words));
    expect(supabase.writes.map((write) => write.op)).toEqual(
      what === 'the delete' ? ['delete'] : [],
    );
  });

  it('deletes only the phase it found', async () => {
    // The last statement of the force path, and the most destructive in the
    // module: unscoped it empties `phases` for every tournament in the
    // database. A delete names its rows only through its filters.
    const supabase = withFoughtStatuses([{ id: 'm1', phase_id: 'swiss-1', status: 'voided' }]);
    const service = new SwissService(as(supabase), ...unusedCollaborators());

    await service.generateSwiss('t1', dto, true).catch(() => undefined);

    expect(writesTo(supabase, 'phases')[0]).toMatchObject({
      op: 'delete',
      filters: [{ method: 'eq', args: ['id', 'swiss-1'] }],
    });
  });
});
