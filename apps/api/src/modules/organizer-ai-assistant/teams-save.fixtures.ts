/**
 * Claude's draft of teams over the team Tournament of `team-drafts.fixtures.ts`: the builder and the draft
 * engine with the real owners of the teams, and `save_teams` played on the seeded rows. Test-only:
 * `apps/api/tsconfig.build.json` lists it by path.
 */
import type { ReadableTeamsDraft } from '@myclash/types';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import {
  mockSupabaseFrom,
  service,
  teamOwners,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';
import { DRAFTS, draftRow, EVENT } from './organizer-ai-assistant.row-drafts.fixtures';
import { teamOwners as realOwners, teamTables, type TeamWorld } from './team-drafts.fixtures';
import { teamsAction } from './teams-save-action';
import { readableTeams, type TeamAsk, type TeamsDraft } from './teams-save-draft';
import { readTeamsGround } from './teams-save-ground';

export type World = Partial<TeamWorld>;

/** An ask of a stored team; `over` holds what is asked. */
export const askOf = (
  teamId: string | null,
  name: string,
  over: Partial<TeamAsk> = {},
): TeamAsk => ({
  teamId,
  name,
  people: [],
  seats: [],
  reservesAdd: [],
  reservesRemove: [],
  remove: [],
  accept: [],
  ...over,
});

/** The tables, the rows under them, and the real owners reading and writing both. */
export function teamWorld(world: World = {}, drafts: SupabaseRow[] = []) {
  const { rows, tables, saveTeams } = teamTables({
    eventId: EVENT,
    tournamentId: TOURNAMENT_1,
    ...world,
  });
  const db = mockSupabase(
    {
      events: { rows: [{ id: EVENT, organization_id: 'org-1', name: 'Lyon Open' }] },
      [DRAFTS]: { rows: drafts, returning: { id: 'draft-1' } },
      audit_log: { data: null, error: null },
      ...tables,
    },
    { save_teams: saveTeams },
  );
  const owners = realOwners(db.service);
  return { db, rows, tables, owners };
}

/** The Tournament as a draft of its teams finds it, with who a builder asks. */
export async function teamGround(world: World = {}) {
  const { db, owners } = teamWorld(world);
  const service = db.service as never;
  const ground = (await readTeamsGround(service, owners, EVENT, TOURNAMENT_1))!;
  return { db: service, owners, ground };
}

/** What the builder answers of `asks`: the action, or the refusals. */
export async function build(world: World, asks: TeamAsk[]) {
  const { db, owners, ground } = await teamGround(world);
  return teamsAction({ db, owners, actorUserId: 'user-1' }, ground, asks);
}
export async function draftOf(world: World, ...asks: TeamAsk[]): Promise<TeamsDraft> {
  const built = await build(world, asks);
  if (!('action' in built)) throw new Error(`no draft: ${JSON.stringify(built)}`);
  // As the database stores it.
  return JSON.parse(JSON.stringify(built.action)) as TeamsDraft;
}
export async function refusalsOf(world: World, ...asks: TeamAsk[]): Promise<string[]> {
  const built = await build(world, asks);
  if (!('refusals' in built)) throw new Error(`no refusal: ${JSON.stringify(built)}`);
  return built.refusals;
}
/** The words of a stored draft. */
export const wordsOf = (draft: TeamsDraft) => readableTeams(draft) as ReadableTeamsDraft;

/**
 * The stored `draft` of a `type` of the teams, applied in the world `now`: the engine over the same rows the
 * owners read, so what the yes wrote shows in `rows`.
 */
export function applying(draft: object, now: World = {}, type = 'teams_save') {
  const world = teamWorld(now, [{ ...draftRow(type, [draft]), tournament_id: TOURNAMENT_1 }]);
  mockSupabaseFrom.mockImplementation((table: string) => world.db.from(table));
  Object.assign(teamOwners, world.owners);
  return { ...world, apply: () => service().applyDraft(EVENT, 'draft-1', 'user-1') };
}

/** Each team of the rows by name: who sits where, `*` for the Captain. */
export function rostersOf(rows: { teams: SupabaseRow[] }): Record<string, string[]> {
  return Object.fromEntries(
    rows.teams.map((team) => [
      team['name'],
      (team['team_slots'] as SupabaseRow[])
        .filter((slot) => slot['retired_at'] === null)
        .map((slot) => {
          const { given_name } = slot['persons'] as { given_name: string };
          const captain = slot['is_captain'] ? '*' : '';
          return `${String(slot['position'] ?? 'R')} ${given_name}${captain}`;
        })
        .sort(),
    ]),
  );
}
