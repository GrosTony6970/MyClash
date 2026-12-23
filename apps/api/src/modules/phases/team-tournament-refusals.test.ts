import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import type { FighterStatusService } from '../matches/fighter-status.service';
import type { SwissPairingService } from '../swiss/swiss-pairing.service';
import type { SwissSeedingService } from '../swiss/swiss-seeding.service';
import type { GenerateSwissDto } from '../swiss/dto/swiss.dto';
import { SwissService } from '../swiss/swiss.service';
import { generateBracketDouble } from '../../common/testing/generate-bracket-double';
import { PhasesService } from './phases.service';
import { withStampedRules } from './match-rules.fixtures';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';

/**
 * Team Longsword runs its Pools and a single elimination bracket. Double elimination and Swiss have
 * no team path (ADR-022, call 2 of slice 1c-1). Asking for either is a 409 the screen can name,
 * before any phase is read or written, whoever asks: the organiser, the assistant, or the 'system'
 * default. A bracket seeded by Swiss rank is refused at generation too, because the fill after the
 * last Pool bout runs as 'system' and only logs its refusal; one seeded by rating is made (ruling
 * 1109). Open Longsword, an individual Tournament, goes on as before.
 */

/**
 * Open Longsword's format runs Pools, Swiss and a double elimination (S3: a phase must be in its
 * format), so each case reaches the kind's refusal, or the phase insert. A team's is none.
 */
const OPEN_FORMAT = { ...DEFAULT_FORMAT, start: 'pools-swiss', ending: 'double_elim' } as const;

const tournament = (kind: 'team' | 'individual') => ({
  id: 't-1',
  entrant_kind: kind,
  format_json: kind === 'individual' ? OPEN_FORMAT : null,
  events: { organization_id: 'org-1' },
});

async function refusal(attempt: Promise<unknown>) {
  const error = await attempt.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
}

describe('generateBracket — a team Tournament', () => {
  const makeService = (kind: 'team' | 'individual') => {
    const supabase = mockSupabase({ tournaments: { rows: [tournament(kind)] } });
    const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };
    const placement = { placeMatches: vi.fn() };
    const service = new PhasesService(
      supabase as never,
      placement as never,
      undefined,
      orgs as never,
    );
    return { service, supabase, orgs };
  };

  const DOUBLE = { phaseType: 'double_elim' } as const;
  const TOURNAMENT_READ = 'id, entrant_kind, format_json, events!inner(organization_id)';

  it('refuses double elimination with a 409 after the admin check, before any phase is read', async () => {
    const { service, supabase, orgs } = makeService('team');

    expect(await refusal(service.generateBracket('t-1', DOUBLE, true, 'user-1'))).toMatchObject({
      reason: 'team_tournament_not_supported',
      message: 'A team Tournament takes no double elimination and no Swiss phase yet.',
    });
    expect(orgs.assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
    expect(queriedTables(supabase.from)).toEqual(['tournaments']);
    expect(selectsFor(supabase.from, 'tournaments')).toEqual([TOURNAMENT_READ]);
    expect(supabase.writes).toEqual([]);
  });

  it("refuses double elimination for the 'system' default too: no caller skips the check", async () => {
    const { service, supabase, orgs } = makeService('team');

    expect(await refusal(service.generateBracket('t-1', DOUBLE, true, 'system'))).toMatchObject({
      reason: 'team_tournament_not_supported',
    });
    expect(orgs.assertOrgRole).not.toHaveBeenCalled();
    expect(queriedTables(supabase.from)).toEqual(['tournaments']);
    expect(selectsFor(supabase.from, 'tournaments')).toEqual([TOURNAMENT_READ]);
    expect(supabase.writes).toEqual([]);
  });

  it('refuses a single elimination seeded by Swiss rank with the named 409, before any phase is read', async () => {
    for (const actor of ['user-1', 'system']) {
      const { service, supabase } = makeService('team');

      expect(
        await refusal(
          service.generateBracket('t-1', { seedingStrategy: 'by-swiss-rank' }, false, actor),
        ),
      ).toMatchObject({ reason: 'team_tournament_not_supported' });
      expect(queriedTables(supabase.from)).toEqual(['tournaments']);
      expect(supabase.writes).toEqual([]);
    }
  });

  // A team is rated by its named seat-holders (ruling 1109): a bracket of teams by rating is made.
  it.each([[{}], [{ seedingStrategy: 'by-rating' as const }]])(
    'lets a single elimination of teams on to its phases (%o), the Tournament read once',
    async (dto) => {
      for (const actor of ['user-1', 'system']) {
        const { service, supabase } = makeService('team');

        // `phases` is not seeded: reaching it is the proof the kind did not refuse.
        await expect(service.generateBracket('t-1', dto, false, actor)).rejects.toThrow(
          'unconfigured table "phases"',
        );
        expect(queriedTables(supabase.from)).toEqual(['tournaments', 'phases']);
      }
    },
  );

  it('lets an individual Tournament on to its phases, double elimination and rating included', async () => {
    const { service, supabase } = makeService('individual');

    await expect(
      service.generateBracket('t-1', { ...DOUBLE, seedingStrategy: 'by-rating' }, false, 'user-1'),
    ).rejects.toThrow('unconfigured table "phases"');
    expect(queriedTables(supabase.from)).toEqual(['tournaments', 'phases']);
  });
});

describe('generateBracket — one team', () => {
  it('says it needs two teams, not two fighters', async () => {
    const supabase = mockSupabase({
      tournaments: { rows: [tournament('team')] },
      phases: { rows: [] },
      teams: {
        rows: [{ id: 'team-a', seed: 1, created_at: '2026-11-01T07:00:00Z', tournament_id: 't-1' }],
      },
    });
    const service = new PhasesService(supabase as never, {} as never, undefined, undefined);

    await expect(service.generateBracket('t-1', {}, false, 'system')).rejects.toThrow(
      'Need at least 2 teams to generate a bracket',
    );
    // The kind came from the one Tournament read; the count reads the format for its rounds.
    expect(selectsFor(supabase.from, 'tournaments')).toEqual([
      'id, entrant_kind, format_json, events!inner(organization_id)',
      'format_json',
    ]);
  });
});

describe('populateBracket and reseedBracketRoundOne — a team double elimination', () => {
  /** A double elimination bracket on Team Longsword: none can be generated, the doors refuse one. */
  const DOUBLE_PHASE = {
    id: 'bracket-1',
    type: 'double_elim',
    config_json: {},
    tournament_id: 't-1',
    tournaments: {
      event_id: 'event-1',
      entrant_kind: 'team',
      events: { organization_id: 'org-1' },
    },
  };
  const makeService = () => {
    const supabase = mockSupabase({ phases: { rows: [DOUBLE_PHASE] } });
    const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };
    const service = new PhasesService(supabase as never, {} as never, undefined, orgs as never);
    return { service, supabase };
  };

  it('populate refuses it with a 409, for the system actor too, before any slot is read', async () => {
    const { service, supabase } = makeService();

    expect(
      await refusal(service.populateBracket('t-1', {}, 'system', { seats: 'keep-seated' })),
    ).toMatchObject({
      reason: 'team_tournament_not_supported',
    });
    expect(queriedTables(supabase.from)).toEqual(['phases']);
    expect(supabase.writes).toEqual([]);
  });

  it('reseed refuses it with a 409, before any slot is read', async () => {
    const { service, supabase } = makeService();

    expect(
      await refusal(service.reseedBracketRoundOne('bracket-1', 'user-1', { strategy: 'snake' })),
    ).toMatchObject({ reason: 'team_tournament_not_supported' });
    // The phase, then the fill's read of the bracket: the reseed is a fill (ruling 1391).
    expect(queriedTables(supabase.from)).toEqual(['phases', 'phases']);
    expect(supabase.writes).toEqual([]);
  });
});

describe('generateSwiss — a team Tournament', () => {
  const makeService = (kind: 'team' | 'individual') => {
    const supabase = mockSupabase({
      phases: { rows: [] },
      tournaments: { rows: [tournament(kind)] },
    });
    const service = new SwissService(
      supabase as never,
      {} as SwissPairingService,
      {} as SwissSeedingService,
      {} as FighterStatusService,
    );
    return { service, supabase };
  };

  it('is refused with a 409 first: before any phase is read, cleared or written', async () => {
    const { service, supabase } = makeService('team');

    expect(await refusal(service.generateSwiss('t-1', {} as GenerateSwissDto))).toMatchObject({
      reason: 'team_tournament_not_supported',
    });
    expect(queriedTables(supabase.from)).toEqual(['tournaments']);
    expect(selectsFor(supabase.from, 'tournaments')).toEqual(['entrant_kind, format_json']);
    expect(supabase.writes).toEqual([]);
  });
});

/**
 * The race (rulings 1108 and 1117). Paul asks for a double elimination bracket, or a Swiss phase,
 * for the empty Open Longsword. The door reads "individual", so its own check passes. Marie
 * switches the Open to team before the phase's insert, and the database refuses the insert
 * (`phase_fits_entrant_kind`, 0290). Paul is told what his own check would have said: the named
 * 409, not a 400 with the trigger's raw text.
 */
describe('a switch to team between the kind check and the write of the phase', () => {
  const REFUSED = {
    code: '23514',
    message:
      'phase_fits_entrant_kind: a team Tournament takes no double_elim phase, and Tournament t-1 is a team one',
  };
  // The read of an older phase finds none; the insert is refused.
  const phases = () => [
    { data: null, error: null },
    { data: null, error: REFUSED },
  ];

  it('generateBracket answers the named 409, not a 400', async () => {
    const generated = generateBracketDouble({ data: null, error: REFUSED });
    const [tables, stamp] = withStampedRules({
      tournaments: { rows: [tournament('individual')] },
      phases: { rows: [] },
      // Four in: the qualify count of 4 passes the count of the entrants still in.
      registrations: {
        rows: ['a', 'b', 'c', 'd'].map((id) => ({
          id,
          tournament_id: 't-1',
          status: 'registered',
        })),
      },
    });
    const supabase = mockSupabase(tables, { ...stamp, ...generated.answers });
    const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };
    const service = new PhasesService(supabase as never, {} as never, undefined, orgs as never);

    expect(
      await refusal(
        service.generateBracket(
          't-1',
          { phaseType: 'double_elim', qualifyCount: 4 },
          false,
          'user-1',
        ),
      ),
    ).toEqual({
      reason: 'team_tournament_not_supported',
      message: 'A team Tournament takes no double elimination and no Swiss phase yet.',
    });
    expect(generated.calls.map((call) => call.p_type)).toEqual(['double_elim']);
    expect(queriedTables(supabase.from)).not.toContain('bracket_slots');
  });

  it('generateSwiss answers the named 409, not a 400', async () => {
    const supabase = mockSupabase({
      tournaments: { rows: [tournament('individual')] },
      phases: phases(),
    });
    const seeding = {
      loadRegistrations: vi.fn().mockResolvedValue([{ id: 'r1' }, { id: 'r2' }]),
      resolveSeeding: vi.fn().mockResolvedValue({ order: ['r1', 'r2'], seed: 7 }),
    };
    const pairing = { commitNextRound: vi.fn() };
    const service = new SwissService(
      supabase as never,
      pairing as unknown as SwissPairingService,
      seeding as unknown as SwissSeedingService,
      {} as FighterStatusService,
    );

    expect(await refusal(service.generateSwiss('t-1', {} as GenerateSwissDto))).toEqual({
      reason: 'team_tournament_not_supported',
      message: 'A team Tournament takes no double elimination and no Swiss phase yet.',
    });
    expect(writesTo(supabase, 'phases').map((write) => write.op)).toEqual(['insert']);
    expect(pairing.commitNextRound).not.toHaveBeenCalled();
  });
});
