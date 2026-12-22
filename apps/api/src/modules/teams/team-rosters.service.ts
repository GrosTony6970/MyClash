import { Injectable } from '@nestjs/common';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { SupabaseService } from '../supabase/supabase.service';
import { writeAcceptanceAudit } from './composition/accept-audit';
import { expectedRoster, memberRows } from './dto/teams.dto';
import { teamsUnderCap } from './team-cap';
import { isSlugTaken } from './team-refusals';
import { checkTeams } from './team-rosters.check';
import { peopleOf } from './team-rosters.list-checks';
import { coded, teamsSaveRefusal } from './team-rosters.refusals';
import type { CheckedTeam, SavedTeam, TeamToSave, TeamsCheck } from './team-rosters.types';
import { pickTeamSlug } from './team-slug';

/**
 * Several teams of a Tournament, new and existing, saved in one call, all or none (ruling 1080.2;
 * `save_teams`, migration 0346): what the assistant writes a roster with. The caller's role and the
 * state of the Tournament are the caller's to ask.
 *
 * Every refusal has a `code`, and holds a name in `params` only (ruling 1080.8).
 */
@Injectable()
export class TeamRostersService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly hemaRatings: HemaRatingsService,
  ) {}

  /** Reads and judges the list, or refuses it: nothing is written (`checkTeams`). */
  async check(
    tournamentId: string,
    teams: readonly TeamToSave[],
    userId: string,
  ): Promise<TeamsCheck> {
    const deps = { db: this.supabase.service, ratings: this.hemaRatings };
    try {
      return await checkTeams(deps, tournamentId, teams, userId);
    } catch (error) {
      throw coded(error);
    }
  }

  /**
   * The same check, then the write. A slug lost to a team made at the same moment is picked once more, as
   * the draw does. Each team whose acceptance was written gets one audit line, as "Accept as it is".
   */
  async save(
    tournamentId: string,
    teams: readonly TeamToSave[],
    userId: string,
  ): Promise<SavedTeam[]> {
    const db = this.supabase.service;
    const checked = await this.check(tournamentId, teams, userId);
    const write = (slugs: readonly string[]) =>
      db.rpc('save_teams', {
        p_tournament_id: tournamentId,
        p_teams: elementsOf(teams, checked.teams, slugs),
      });
    let written = await write(checked.slugs);
    if (written.error && isSlugTaken(written.error)) {
      written = await write((await teamsUnderCap(db, tournamentId)).slugs);
    }
    if (written.error) {
      const personIds = teams.flatMap((team) => (team.roster ? peopleOf(team.roster) : []));
      const stored = checked.teams.flatMap(({ teamId, called }) =>
        teamId === null ? [] : [[teamId, called] as const],
      );
      const rosterIds = teams.flatMap(({ teamId, roster }) => (teamId && roster ? [teamId] : []));
      const save = { db, tournamentId, personIds, teams: new Map(stored), rosterIds };
      throw await teamsSaveRefusal(save, written.error);
    }
    const ids = written.data as string[];
    const saved = checked.teams.map(({ name, ratingsNotRead }, at) => ({
      teamId: ids[at]!,
      name,
      ratingsNotRead,
    }));
    for (const [at, { accepts }] of checked.teams.entries()) {
      if (accepts.length === 0) continue;
      await writeAcceptanceAudit(db, {
        actorUserId: userId,
        tournamentId,
        teamId: saved[at]!.teamId,
        teamName: saved[at]!.name,
        kinds: accepts.map((accept) => accept.kind),
      });
    }
    return saved;
  }
}

/** `p_teams`: each team with the parts it changes, as the PRESENCE of a key decides (0346). */
function elementsOf(
  teams: readonly TeamToSave[],
  checked: readonly CheckedTeam[],
  slugs: readonly string[],
): Array<Record<string, unknown>> {
  const taken = new Set(slugs);
  return teams.map((team, at) => {
    const { name, size, ratings, accepts } = checked[at]!;
    const parts = {
      ...(team.color !== undefined && { color: team.color }),
      ...(team.seed !== undefined && { seed: team.seed }),
      ...(team.roster && { size, members: memberRows(team.roster), ratings }),
      ...((team.roster || accepts.length > 0) && { accepts }),
    };
    if (team.teamId === null) {
      const slug = pickTeamSlug(name, taken);
      taken.add(slug);
      return { name, slug, size, ...parts };
    }
    return {
      id: team.teamId,
      ...(team.name !== undefined && { name }),
      ...('accepts' in parts && { expected: expectedRoster({ expected: team.expected! }) }),
      ...parts,
    };
  });
}
