/** A League with two links, for the tests of when it was last counted, and by which settings (0367). */
import { vi } from 'vitest';
import { mockSupabase, writesTo, type TableSeed } from '../../common/testing/supabase-chain';
import { LeaguesService, settingsKeyOf } from './leagues.service';

export const BEGAN = '2026-08-01T12:00:00.000Z';
export const config = {
  scoringSystem: 'ffamhe_tf_2026',
  rankingDimensions: 'weapon',
  tieBreakers: [],
};
/** What the links scored by `config` hold. */
export const KEY = settingsKeyOf(config as never);
const LEAGUE = { id: 'L1', scoring_config: {}, finalized_at: null };

/** An approved link of L1; one with a date was scored by `config`. */
export const link = (
  tournamentId: string,
  name: string,
  computedAt: string | null,
  leagueId = 'L1',
) => ({
  ...{ id: `link-${tournamentId}`, league_id: leagueId, tournament_id: tournamentId },
  ...{ status: 'approved', league_groups: null, computed_at: computedAt },
  settings_key: computedAt === null ? null : KEY,
  leagues: { ...LEAGUE, id: leagueId },
  tournaments: {
    ...{ id: tournamentId, name, event_id: 'e1', status: 'running' },
    events: { organization_id: 'org-1', event_kind: 'standard', status: 'published' },
  },
});

export const EVENT = { organization_id: 'org-1', event_kind: 'standard', status: 'published' };

export const tournament = (id: string, eventId: string) => ({
  ...{ id, event_id: eventId, weapon: 'Longsword', status: 'running', entrant_kind: 'individual' },
  events: EVENT,
});

/** What feeds no League: `[what, its own fields, its Event's]`. */
export const FEEDS_NOTHING = [
  ['a draft Tournament', { status: 'draft' }, {}],
  ['a Tournament of a draft Event', {}, { status: 'draft' }],
  ['a Tournament of a test Event', {}, { event_kind: 'test' }],
  ['a Tournament of a club Event', {}, { event_kind: 'club' }],
] as const;

/** T1 of Event A (`e1`) and T2 of Event B (`e2`), both linked; their last bouts moved on 30 July. */
const tables = (links: Array<ReturnType<typeof link>>): Record<string, TableSeed> => ({
  leagues: { rows: [LEAGUE] },
  league_tournament_links: { rows: links },
  tournaments: { rows: [tournament('t1', 'e1'), tournament('t2', 'e2')] },
  league_tournament_results: { rows: [] },
  league_organization_roles: { rows: [] },
  matches: {
    rows: ['t1', 't2'].map((id) => ({
      updated_at: '2026-07-30T09:00:00Z',
      phases: { tournament_id: id },
    })),
  },
});

export const BOTH = [link('t1', 'Longsword', null), link('t2', 'Rapier', null)];

export function world(
  links: Array<ReturnType<typeof link>> = BOTH,
  over: Record<string, TableSeed> = {},
  ranked: { error: unknown } = { error: null },
) {
  const db = mockSupabase(
    { ...tables(links), ...over },
    {
      replace_league_tournament_results: () => ({ data: null, error: null }),
      replace_league_rankings: () => ({ data: null, error: ranked.error as never }),
    },
  );
  const placement = {
    // Not decided, and the read takes a minute.
    getTournamentPlacements: vi.fn(async () => {
      vi.advanceTimersByTime(60_000);
      return { decided: false, byEntrantId: new Map(), ordered: [] };
    }),
  };
  /** The settings of the League now: a test may change them. */
  const settings = { now: config as Record<string, unknown> };
  const scoring = {
    resolveConfig: async () => settings.now,
    computeRankingsFromContributions: () => [],
  };
  const orgs = { assertOrgRole: async () => undefined };
  const service = new LeaguesService(
    db as never,
    orgs as never,
    scoring as never,
    placement as never,
  );
  // Who may do it is another test's story.
  Object.assign(service, { assertCanManageLeague: async () => undefined });
  /** Each write of a date: what, and the rows it is held to. */
  const dates = () =>
    writesTo(db, 'league_tournament_links').map(({ row, filters }) => [
      row,
      filters.map(({ method, args }) => [method, ...args]),
    ]);
  return { db, service, dates, settings };
}
