import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TOURNAMENT_VISIBILITY_SELECT } from '../../common/auth/competition-visibility';
import { makeSupabase, orgId, tournamentId, userId } from './tournament-query.service.fixtures';
import { TournamentQueryService } from './tournament-query.service';
import type { TournamentQueryToolsService } from './tournament-query.tools.service';

/** A referee on the Event's list, under a setting that admits referees; not an org member. */
const REFEREE_WORLD = {
  tournament_query_settings: { access_policy: 'organizers_head_judges', rate_limit_per_hour: 60 },
  global_persons: { id: 'g1' },
  event_referees: { person_id: 'g1' },
};

describe('the panel hides a draft Tournament (ruling 1133)', () => {
  const unknown = new NotFoundException(`Tournament ${tournamentId} not found`);
  let organizations: { assertOrgRole: ReturnType<typeof vi.fn> };
  let aiUsage: {
    generateWithCap: ReturnType<typeof vi.fn>;
    getUsageSummary: ReturnType<typeof vi.fn>;
    estimateCall: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    organizations = { assertOrgRole: vi.fn(async () => undefined) };
    aiUsage = {
      generateWithCap: vi.fn(),
      getUsageSummary: vi.fn(async () => ({ totalSpendEur: 0.42, cap: 5 })),
      estimateCall: vi.fn(async () => 0.01),
    };
  });

  function build(tournamentStatus: string) {
    const db = makeSupabase({ tournamentStatus, answers: REFEREE_WORLD });
    const tools = {
      getToolContext: vi.fn(async () => ({
        weapons: [],
        poolNames: [],
        liceNumbers: [],
        divisions: [],
      })),
    } as unknown as TournamentQueryToolsService;
    const service = new TournamentQueryService(
      db as never,
      organizations as never,
      aiUsage as never,
      tools,
    );
    return { db, service };
  }

  /** How many times the public Tournament gate's visibility read ran. */
  function gateReads(db: ReturnType<typeof makeSupabase>) {
    const chains = db.service.from.mock.results.filter((_, i) => db.touched[i] === 'tournaments');
    return chains
      .map((result) => (result.value as { select: ReturnType<typeof vi.fn> }).select)
      .filter((select) =>
        select.mock.calls.some(([columns]) => columns === TOURNAMENT_VISIBILITY_SELECT),
      ).length;
  }

  it('answers a draft Tournament as an unknown one on all three routes, reading no setting', async () => {
    organizations.assertOrgRole.mockRejectedValue(new ForbiddenException('no'));
    const { db, service } = build('draft');
    await expect(
      service.estimate(tournamentId, userId, { question: 'Top', locale: 'en' }),
    ).rejects.toThrow(unknown);
    await expect(
      service.query(tournamentId, userId, { question: 'Top', locale: 'en' }),
    ).rejects.toThrow(unknown);
    await expect(service.history(tournamentId, userId)).rejects.toThrow(unknown);
    expect(gateReads(db)).toBe(3);
    expect(db.touched).not.toContain('tournament_query_settings');
    expect(db.touched).not.toContain('tournament_query_history');
    expect(aiUsage.generateWithCap).not.toHaveBeenCalled();
  });

  it('lets an org admin into a draft Tournament', async () => {
    const { db, service } = build('draft');
    const result = await service.estimate(tournamentId, userId, { question: 'Top', locale: 'en' });
    expect(result.allowed).toBe(true);
    expect(gateReads(db)).toBe(1);
    expect(organizations.assertOrgRole).toHaveBeenCalledWith(orgId, userId, 'admin');
  });

  it('lets the referee into a published Tournament', async () => {
    organizations.assertOrgRole.mockRejectedValue(new ForbiddenException('no'));
    const { db, service } = build('published');
    await expect(
      service.estimate(tournamentId, userId, { question: 'Top', locale: 'en' }),
    ).resolves.toMatchObject({ allowed: true });
    await expect(service.history(tournamentId, userId)).resolves.toEqual({ queries: [] });
    expect(gateReads(db)).toBe(2);
  });
});
