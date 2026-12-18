import { randomInt } from 'node:crypto';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Locale } from '@myclash/i18n';
import { shuffledWith } from '@myclash/rules/scheduling';
import { holdsRatingRule, teamRulesOf } from '@myclash/types/team-rules';
import type { DrawCandidates, TeamDrawAnswer } from '@myclash/types/team-view';
import { insertAuditLog } from '../../common/audit-log';
import { databaseFailed } from '../../common/database-failed';
import { databaseReason } from '../../common/log-reason';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { SupabaseService } from '../supabase/supabase.service';
import { assertCreateSizeFits } from './composition/create-check';
import {
  freshRatingsOf,
  type MembersCheckDeps,
  type RatingSent,
} from './composition/members-check';
import { personsOf } from './composition/members-reads';
import { drawnTeamName, drawnTeamNumber } from './drawn-name/drawn-team-name';
import type { DrawTeamsDto } from './dto/teams.dto';
import { drawCandidatesOf, drawTournamentOf, type DrawTournament } from './team-draw.candidates';
import { dealTeams } from './team-draw-deal';
import { isDrawNameTaken, teamDrawRefusal, teamDrawTooFew } from './team-draw-refusals';
import { pickTeamSlug } from './team-slug';

/** One element of 0326's `p_teams`. */
interface DrawnTeam {
  name: string;
  slug: string;
  seed: number;
  size: number;
  members: { person_id: string; position: number }[];
  ratings: RatingSent[];
}

/**
 * Team draw (slice 5, D15, D16; the spec's call 16): the people the organiser ticked, dealt in a
 * snake into new teams of the Tournament's size, written all or none by `draw_teams` (0326).
 *
 * - The order sent, or ("At random") that order shuffled with a new seed of the server's; the
 *   snake deals it (`dealTeams`); the last people over a whole team stay out and are answered.
 * - Names "Team N" in the organiser's language ("Équipe N", ruling 1425), after the highest drawn
 *   name the Tournament holds in any language (`drawnTeamNumber`); slugs by `pickTeamSlug`; each
 *   team's seed its rank
 *   in the deal, after the highest seed held: a second draw follows the first in seed order.
 * - Under a rating rule with a weapon, each member's rating read today goes with her team: what a
 *   roster save freezes (0304). A snapshot that cannot be read sends none for those with an id,
 *   and the answer says `ratingsNotRead`, as a roster save's does (Call 33).
 * - The 409 of a team rule is not asked (D15): a drawn team that breaks one is made, and the Teams
 *   list marks it.
 *
 * THE RACE, named: the names are read before `draw_teams` takes its lock, so two draws at once
 * meet on the name key first. The loser reads the names again and writes once more; a second
 * collision is answered as a create's `team_name_taken`.
 */
@Injectable()
export class TeamDrawService {
  private readonly logger = new Logger(TeamDrawService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly hemaRatings: HemaRatingsService,
  ) {}

  private get deps(): MembersCheckDeps {
    return { db: this.supabase.service, ratings: this.hemaRatings };
  }

  drawCandidates(tournamentId: string, weapon: string | undefined): Promise<DrawCandidates> {
    return drawCandidatesOf(this.deps, tournamentId, weapon);
  }

  async draw(tournamentId: string, dto: DrawTeamsDto, userId: string): Promise<TeamDrawAnswer> {
    const db = this.supabase.service;
    const tournament = await drawTournamentOf(db, tournamentId);
    const size = tournament.team_default_size;
    if (size == null) {
      throw new BadRequestException({
        code: 'team_size_required',
        message: 'This Tournament has no default team size: set one first.',
      });
    }
    assertCreateSizeFits(tournament.team_rules, size);
    const order =
      dto.mode === 'random' ? shuffledWith(dto.personIds, randomInt(2 ** 31)) : dto.personIds;
    const { teams, leftOver } = dealTeams(order, size);
    if (teams.length === 0) throw teamDrawTooFew(dto.personIds.length, size);
    const { ratings, notRead } = await this.ratingsOf(tournament, teams.flat());
    const write = async () =>
      db.rpc('draw_teams', {
        p_tournament_id: tournamentId,
        p_teams: await this.drawnTeams(tournamentId, { teams, size, locale: dto.locale }, ratings),
      });
    let written = await write();
    if (written.error && isDrawNameTaken(written.error)) written = await write();
    if (written.error) {
      throw await teamDrawRefusal({ db, tournamentId, personIds: teams.flat() }, written.error);
    }
    await this.audit(userId, tournamentId, teams.length, dto.mode);
    return { teamIds: (written.data ?? []) as string[], leftOver, ratingsNotRead: notRead };
  }

  /**
   * The ratings to freeze, by Person: none without a rating rule and a weapon. `notRead`: the
   * snapshot could not be read, and the members with an id have none taken.
   */
  private async ratingsOf(
    tournament: DrawTournament,
    people: readonly string[],
  ): Promise<{ ratings: Map<string, RatingSent>; notRead: boolean }> {
    const rules = teamRulesOf(tournament.team_rules);
    // An empty weapon is none, as `teamFactsOf` reads it.
    const weapon = tournament.weapon || null;
    if (rules === null || !holdsRatingRule(rules) || weapon === null) {
      return { ratings: new Map(), notRead: false };
    }
    const persons = await personsOf(this.supabase.service, tournament.event_id, people);
    const fresh = await freshRatingsOf(this.deps, weapon, persons, people, 'at a Team draw');
    const ratings = new Map(
      [...fresh.byPerson].map(([personId, rating]) => [
        personId,
        { person_id: personId, weapon, rating },
      ]),
    );
    return { ratings, notRead: fresh.notRead };
  }

  /**
   * `p_teams`: "Team N" in the organiser's language, after the highest drawn name held in any,
   * each with a free slug, in deal order.
   */
  private async drawnTeams(
    tournamentId: string,
    { teams, size, locale }: { teams: readonly string[][]; size: number; locale: Locale },
    ratings: ReadonlyMap<string, RatingSent>,
  ): Promise<DrawnTeam[]> {
    const { data, error } = await this.supabase.service
      .from('teams')
      .select('name, slug, seed')
      .eq('tournament_id', tournamentId);
    if (error) throw databaseFailed('the read of teams', error);
    const held = (data ?? []) as Array<{ name: string; slug: string; seed: number | null }>;
    const highest = Math.max(0, ...held.map((t) => drawnTeamNumber(t.name)));
    const lastSeed = Math.max(0, ...held.map((t) => t.seed ?? 0));
    const slugs = new Set(held.map((t) => t.slug));
    return teams.map((members, rank) => {
      const name = drawnTeamName(locale, highest + rank + 1);
      const slug = pickTeamSlug(name, slugs);
      slugs.add(slug);
      return {
        name,
        slug,
        seed: lastSeed + rank + 1,
        size,
        members: members.map((personId, at) => ({ person_id: personId, position: at + 1 })),
        ratings: members.flatMap((personId) => ratings.get(personId) ?? []),
      };
    });
  }

  /** One line per draw: how many teams and how. Best effort: a draw never fails on its log. */
  private async audit(userId: string, tournamentId: string, teams: number, mode: string) {
    const notWritten = (reason: string) =>
      this.logger.warn(
        `The Team draw audit of Tournament ${tournamentId} was not written (${reason})`,
      );
    try {
      const { error } = await insertAuditLog(this.supabase.service as SupabaseClient, {
        actorUserId: userId,
        action: 'team.draw',
        entityType: 'tournament',
        entityId: tournamentId,
        payload: { teams, mode },
      });
      if (error) notWritten(databaseReason(error));
    } catch {
      notWritten('the write threw');
    }
  }
}
