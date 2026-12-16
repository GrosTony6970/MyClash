import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import type { FighterStatusService } from '../matches/fighter-status.service';
import type { SwissPairingService } from '../swiss/swiss-pairing.service';
import type { SwissSeedingService } from '../swiss/swiss-seeding.service';
import type { GenerateSwissDto } from '../swiss/dto/swiss.dto';
import { SwissService } from '../swiss/swiss.service';
import { bracketEntrantsOf } from './entrant-reads';
import { formatOrRefused, isFormatDamaged } from './format-damaged';
import { PhasesService } from './phases.service';
import { formatOfTournament } from './pool-phases';
import { roundContext } from './pool-rounds/round-context';

/**
 * Ruling 84: the Rapier Cup's stored format is damaged (a row edited by hand, an old import). Its
 * Pools, Bracket and Swiss pages, and every draw, answer a named 409 `format_damaged`, never a
 * server error: the page says so, with the way to the Format tab where it is repaired.
 */
const DAMAGED = { poolRounds: 7 };
const tournament = {
  id: 't-1',
  entrant_kind: 'individual',
  format_json: DAMAGED,
  weapon: null,
  event_id: 'e-1',
  events: { organization_id: 'org-1' },
};
const world = () =>
  mockSupabase({
    tournaments: { rows: [tournament] },
    phases: { rows: [] },
    registrations: { rows: [] },
  });

async function refusalOf(attempt: Promise<unknown>) {
  const error = await attempt.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
}
const NAMED = { code: 'format_damaged', tournamentId: 't-1' };

describe('formatOrRefused', () => {
  it('reads a format, and refuses a damaged one by name, with its Tournament', () => {
    expect(formatOrRefused(null, 't-1').ending).toBe('single_elim');
    let thrown: unknown;
    try {
      formatOrRefused(DAMAGED, 't-1');
    } catch (error) {
      thrown = error;
    }
    expect((thrown as ConflictException).getResponse()).toMatchObject({
      ...NAMED,
      message: "This tournament's format cannot be read. Repair it on its Format tab.",
    });
    expect(isFormatDamaged(thrown)).toBe(true);
    expect(isFormatDamaged(new ConflictException({ code: 'other' }))).toBe(false);
    expect(isFormatDamaged(new Error('x'))).toBe(false);
  });
});

describe('a damaged format on its pages and draws: a named 409, never a 5xx', () => {
  it('the one read of a Tournament format (pool rounds, standings, the phase reads)', async () => {
    expect(await refusalOf(formatOfTournament(world().service as never, 't-1'))).toMatchObject(
      NAMED,
    );
  });

  it('the bracket page’s count of entrants', async () => {
    expect(await refusalOf(bracketEntrantsOf(world().service as never, 't-1'))).toMatchObject(
      NAMED,
    );
  });

  it('a round draw', async () => {
    expect(await refusalOf(roundContext(world().service as never, 't-1', 2))).toMatchObject(NAMED);
  });

  it('Generate pools and Generate bracket, writing nothing', async () => {
    const supabase = world();
    const service = new PhasesService(
      supabase as never,
      { placeMatches: vi.fn() } as never,
      undefined,
      { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    );
    expect(await refusalOf(service.generatePools('t-1', {} as never, true, 'u1'))).toMatchObject(
      NAMED,
    );
    expect(await refusalOf(service.generateBracket('t-1', {}, true, 'u1'))).toMatchObject(NAMED);
    expect(supabase.writes).toEqual([]);
  });

  it('Generate Swiss, writing nothing', async () => {
    const supabase = world();
    const service = new SwissService(
      supabase as never,
      {} as SwissPairingService,
      {} as SwissSeedingService,
      {} as FighterStatusService,
    );
    expect(
      await refusalOf(service.generateSwiss('t-1', {} as GenerateSwissDto, true)),
    ).toMatchObject(NAMED);
    expect(supabase.writes).toEqual([]);
  });
});
