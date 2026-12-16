/**
 * The format's refusal at each phase door (S3, Task 4; spec "Refusal"). Marie's Tournament is
 * "Swiss, then single elimination". A script asks for its Pools: refused, before anything is read
 * past the Tournament, written or deleted. A Tournament made with no format is "Pools, then single
 * elimination": a Swiss phase or a double elimination asked of it is refused too (Review Focus 1).
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FORMAT,
  bracketTypeOf,
  withCard,
  type FormatCardId,
} from '@myclash/types/tournament-format';
import { mockSupabase, queriedTables } from '../../common/testing/supabase-chain';
import type { FighterStatusService } from '../matches/fighter-status.service';
import type { SwissPairingService } from '../swiss/swiss-pairing.service';
import type { SwissSeedingService } from '../swiss/swiss-seeding.service';
import type { GenerateSwissDto } from '../swiss/dto/swiss.dto';
import { SwissService } from '../swiss/swiss.service';
import { phaseNotInFormat } from './format-gate';
import { PhasesService } from './phases.service';

const card = (id: FormatCardId) => withCard(DEFAULT_FORMAT, id);

const tournament = (format: unknown) => ({
  id: 't-1',
  entrant_kind: 'individual',
  format_json: format,
  weapon: null,
  event_id: 'e-1',
  events: { organization_id: 'org-1' },
});

async function refusal(attempt: Promise<unknown>) {
  const error = await attempt.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
}

function phasesService(format: unknown) {
  const supabase = mockSupabase({
    tournaments: { rows: [tournament(format)] },
    phases: { rows: [] },
  });
  const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn() } as never,
    undefined,
    orgs as never,
  );
  return { service, supabase };
}

describe('phaseNotInFormat and bracketTypeOf', () => {
  it('lets a type of the format through, and names one it lacks', () => {
    expect(phaseNotInFormat(card('swiss-single'), 'swiss')).toBeNull();
    expect(phaseNotInFormat(card('swiss-single'), 'pool')?.getResponse()).toMatchObject({
      reason: 'phase_not_in_format',
      phase: 'pool',
    });
  });

  // The review of S3 (nit): MCP and the draft page show this sentence; it says the phase in words.
  it('says the phase it lacks in words, never by its code', () => {
    const said = (type: 'pool' | 'swiss' | 'single_elim' | 'double_elim') =>
      (phaseNotInFormat(card('bracket-only'), type)?.getResponse() as { message: string }).message;
    expect(said('double_elim')).toBe(
      "This Tournament's format has no double elimination bracket: add it to the format first.",
    );
    expect(said('pool')).toBe(
      "This Tournament's format has no Pools: add them to the format first.",
    );
    expect(said('swiss')).toContain('no Swiss phase: add it');
  });

  it("builds the format's ending, single elimination when it has none", () => {
    expect(bracketTypeOf(card('pools-double'))).toBe('double_elim');
    expect(bracketTypeOf(card('pools-single'))).toBe('single_elim');
    expect(bracketTypeOf(card('pools-only'))).toBe('single_elim');
  });
});

describe('Generate pools', () => {
  it('refuses Pools to "Swiss, then single elimination", a forced redraw too, writing nothing', async () => {
    const { service, supabase } = phasesService(card('swiss-single'));

    expect(await refusal(service.generatePools('t-1', {} as never, true, 'u1'))).toMatchObject({
      reason: 'phase_not_in_format',
      phase: 'pool',
    });
    expect(queriedTables(supabase.from)).toEqual(['phases', 'tournaments']);
    expect(supabase.writes).toEqual([]);
  });
});

describe('an empty Pool', () => {
  it('refuses the first Pool of "Bracket only", writing nothing', async () => {
    const { service, supabase } = phasesService(card('bracket-only'));

    expect(await refusal(service.addEmptyPool('t-1', 'u1'))).toMatchObject({
      reason: 'phase_not_in_format',
      phase: 'pool',
    });
    expect(supabase.writes).toEqual([]);
  });
});

describe('Generate bracket', () => {
  it('refuses a bracket to "Pools only", a forced one too: nothing past the Tournament is read', async () => {
    const { service, supabase } = phasesService(card('pools-only'));

    expect(await refusal(service.generateBracket('t-1', {}, true, 'u1'))).toMatchObject({
      reason: 'phase_not_in_format',
      phase: 'single_elim',
    });
    expect(queriedTables(supabase.from)).toEqual(['tournaments']);
    expect(supabase.writes).toEqual([]);
  });

  it('refuses a double elimination to a Tournament made with no format', async () => {
    const { service, supabase } = phasesService(null);

    expect(
      await refusal(service.generateBracket('t-1', { phaseType: 'double_elim' }, false, 'u1')),
    ).toMatchObject({ reason: 'phase_not_in_format', phase: 'double_elim' });
    expect(supabase.writes).toEqual([]);
  });

  it('a double elimination sent to "Pools, then single elimination" is refused, not built', async () => {
    const { service } = phasesService(card('pools-single'));

    expect(
      await refusal(service.generateBracket('t-1', { phaseType: 'double_elim' }, false, 'u1')),
    ).toMatchObject({ phase: 'double_elim' });
  });

  it('with no type sent, "Pools, then double elimination" passes the gate', async () => {
    const { service, supabase } = phasesService(card('pools-double'));

    // `bracket_slots` and the rest are not seeded: reaching past the phases is the proof.
    await service.generateBracket('t-1', {}, false, 'u1').catch(() => {});

    expect(queriedTables(supabase.from).slice(0, 2)).toEqual(['tournaments', 'phases']);
  });
});

describe('Generate Swiss', () => {
  it('refuses Swiss to a Tournament made with no format, a forced one too: no phase read or cleared', async () => {
    const supabase = mockSupabase({ tournaments: { rows: [tournament(null)] } });
    const service = new SwissService(
      supabase as never,
      {} as SwissPairingService,
      {} as SwissSeedingService,
      {} as FighterStatusService,
    );

    expect(await refusal(service.generateSwiss('t-1', {} as GenerateSwissDto, true))).toMatchObject(
      { reason: 'phase_not_in_format', phase: 'swiss' },
    );
    expect(queriedTables(supabase.from)).toEqual(['tournaments']);
    expect(supabase.writes).toEqual([]);
  });
});
