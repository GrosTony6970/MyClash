/**
 * Generate refuses a bracket above the entrants still in (ruling 1373; Calls 5, 6, 8, 9). Six
 * Fighters are registered in the Longsword Tournament: a qualify count of 8 is refused, and so is a
 * bracket of 16 (two byes would meet in the first round). A team Tournament counts the teams still
 * in: Lyon is out, three are left. Nothing is written before a refusal. Each case where the base
 * answered otherwise says what it answered.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { withStampedRules } from './match-rules.fixtures';
import { T } from './phases.seeding-out.fixtures';
import { PhasesService } from './phases.service';

const TF = { ruleset_code: 'TF_v1', ruleset_version: '1.1.0' };
const tournament = (kind: 'individual' | 'team', ending?: 'double_elim'): SupabaseRow => ({
  id: T,
  format_json: ending ? { poolRounds: 1, cuts: [], ranking: 'last-round', ending } : null,
  weapon: null,
  event_id: 'event-1',
  entrant_kind: kind,
  events: { organization_id: 'org-1' },
  ...TF,
});
const SIX = ['anna', 'ben', 'chloe', 'dan', 'eve', 'fanny'];
/** Six registered, and the two a bracket does not count: a withdrawn one, another Tournament's. */
const REGISTRATIONS: SupabaseRow[] = [
  ...SIX.map((id) => ({ id, tournament_id: T, status: 'registered' })),
  { id: 'gus', tournament_id: T, status: 'withdrawn' },
  { id: 'hana', tournament_id: 't-other', status: 'registered' },
];
const team = (id: string, seed: number, out: string | null = null): SupabaseRow => ({
  id,
  seed,
  created_at: '2026-11-01T08:00:00.000Z',
  tournament_id: T,
  out_status: out,
});
const TEAMS = [team('lyon', 1, 'withdrawn'), team('paris', 2), team('nice', 3), team('metz', 4)];

function makeService(kind: 'individual' | 'team', ending?: 'double_elim') {
  const entrants: Record<string, TableSeed> =
    kind === 'team' ? { teams: { rows: TEAMS } } : { registrations: { rows: REGISTRATIONS } };
  const supabase = mockSupabase(
    ...withStampedRules({
      tournaments: { rows: [tournament(kind, ending)] },
      ...entrants,
      phases: { rows: [], returning: { id: 'phase-new' } },
      bracket_slots: { rows: [], returning: (_row, i) => ({ id: `slot-${i}` }) },
      matches: { rows: [] },
      audit_log: { rows: [] },
    }),
  );
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    { assertOrgRole: vi.fn(() => Promise.resolve()) } as never,
  );
  return { service, supabase };
}

type Db = ReturnType<typeof makeService>['supabase'];

/** The 400's whole body. */
async function refusalOf(attempt: Promise<unknown>) {
  const error = await attempt.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(BadRequestException);
  return (error as BadRequestException).getResponse();
}

/** Nothing written: no phase, no slot, no bout. */
function expectNoWrite(db: Db) {
  expect(writesTo(db, 'phases')).toEqual([]);
  expect(writesTo(db, 'bracket_slots')).toEqual([]);
  expect(writesTo(db, 'matches')).toEqual([]);
}

/** The count read of the Registrations still in: one paged read, its page and the empty one. */
function expectOneCountRead(db: Db) {
  const counts = selectsFor(db.from, 'registrations').filter((select) => select === 'id');
  expect(counts).toEqual(['id', 'id']);
  expect(filtersFor(db.from, 'registrations', 'eq').slice(0, 2)).toEqual([
    ['tournament_id', T],
    ['tournament_id', T],
  ]);
  expect(filtersFor(db.from, 'registrations', 'in').slice(0, 2)).toEqual([
    ['status', ['registered', 'checked_in']],
    ['status', ['registered', 'checked_in']],
  ]);
}

describe('a qualify count above the entrants still in', () => {
  it('six registered, qualify 8: refused, nothing written', async () => {
    const { service, supabase } = makeService('individual');
    // Base: 201, a bracket of 8 whose two last seed sides wait for nobody.
    expect(await refusalOf(service.generateBracket(T, { qualifyCount: 8 }, false, 'u-1'))).toEqual({
      code: 'bracket_above_entrants',
      message:
        'Only 6 are still in: a bracket cannot qualify 8. Lower the qualify count, or leave it ' +
        'on Auto and pick a bracket size: the places above 6 are then byes.',
      entrantsIn: 6,
      qualifyCount: 8,
    });
    expectNoWrite(supabase);
    expectOneCountRead(supabase);
    expect(selectsFor(supabase.from, 'registrations')).toEqual(['id', 'id']);
  });

  it('a team Tournament of four, Lyon out, qualify 4: refused with three still in', async () => {
    const { service, supabase } = makeService('team');
    // Base: 201, a bracket of 4 with a seed side for Lyon's place.
    expect(
      await refusalOf(service.generateBracket(T, { qualifyCount: 4 }, false, 'u-1')),
    ).toMatchObject({ code: 'bracket_above_entrants', entrantsIn: 3, qualifyCount: 4 });
    expectNoWrite(supabase);
    expect(selectsFor(supabase.from, 'teams')).toEqual([
      'id, seed, created_at',
      'id, seed, created_at',
    ]);
    expect(filtersFor(supabase.from, 'teams', 'is')).toEqual([
      ['out_status', null],
      ['out_status', null],
    ]);
  });

  it('six registered, qualify 6: the count read once (the base read none), and made', async () => {
    const { service, supabase } = makeService('individual');
    await service.generateBracket(T, { qualifyCount: 6 }, false, 'u-1');
    expectOneCountRead(supabase);
    const phase = writesTo(supabase, 'phases').find((write) => write.op === 'insert');
    expect((phase?.row as SupabaseRow)['config_json']).toMatchObject({ fighterCount: 6 });
  });
});

describe('a bracket size where two byes meet', () => {
  it('six registered, size 16: refused, the largest size 8', async () => {
    const { service, supabase } = makeService('individual');
    // Base: 201, with first-round bouts between two byes (seeds 7 v 10 and 9 v 8 are bye v bye; 11 v 6 is not).
    expect(await refusalOf(service.generateBracket(T, { bracketSize: 16 }, false, 'u-1'))).toEqual({
      code: 'bracket_byes_meet',
      message:
        'A bracket of 16 for 6 has a first-round bout between two byes, and the bout after it ' +
        'would wait for ever. Pick a bracket size of 8 or less.',
      bracketSize: 16,
      fighterCount: 6,
      largestSize: 8,
    });
    expectNoWrite(supabase);
  });

  // A double elimination bracket has no byes: the size is the builder's to refuse, in its words.
  it('six registered, size 16, a format that ends in double elimination: no word of byes', async () => {
    const { service, supabase } = makeService('individual', 'double_elim');
    // Base: "Pick a bracket size of 8 or less", and 8 is refused too.
    expect(await refusalOf(service.generateBracket(T, { bracketSize: 16 }, false, 'u-1'))).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message:
        'bracketSize (16) must be <= fighterCount (6) — double elimination requires a full ' +
        'bracket, because byes in the winners bracket leave the losers bracket unfillable',
    });
    expectNoWrite(supabase);
  });

  it('six registered, Auto: the count read once, as the base, and made for six', async () => {
    const { service, supabase } = makeService('individual');
    await service.generateBracket(T, {}, false, 'u-1');
    expectOneCountRead(supabase);
    const phase = writesTo(supabase, 'phases').find((write) => write.op === 'insert');
    expect((phase?.row as SupabaseRow)['config_json']).toMatchObject({ fighterCount: 6 });
  });
});
