import { randomInt } from 'node:crypto';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Locale } from '@myclash/i18n';
import { shuffledWith } from '@myclash/rules/scheduling';
import { holdsRatingRule, teamRulesOf } from '@myclash/types/team-rules';
import type { DrawCandidates, TeamDrawAnswer } from '@myclash/types/team-view';
import { insertAuditLog } from '../../common/audit-log';
import { databaseFailed, pagedReadOrFault } from '../../common/database-failed';
import { databaseReason } from '../../common/log-reason';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { SupabaseService } from '../supabase/supabase.service';
import { assertCreateSizeFits } from './composition/create-check';
import {
  freshRatingsOf,
  type MembersCheckDeps,
  type RatingSent,
} from './composition/members-check';
import { namesOnEvent, personsOf } from './composition/members-reads';
import { isDrawn } from './composition/refresh';
import { drawnTeamName, drawnTeamNumber } from './drawn-name/drawn-team-name';
import type { DrawTeamsDto } from './dto/teams.dto';
import { drawCandidatesOf, drawTournamentOf, type DrawTournament } from './team-draw.candidates';
import { dealTeams } from './team-draw-deal';
import {
  isDrawNameTaken,
  teamDrawDrawn,
  teamDrawFull,
  teamDrawNoWeapon,
  teamDrawRatingsNotRead,
  teamDrawRefusal,
  teamDrawSeated,
  teamDrawTooFew,
} from './team-draw-refusals';
import { memberRefusal } from './team-member-refusals';
import { seatedAmong, teamRostersOf } from './team-roster-read';
import { pickTeamSlug } from './team-slug';

/** A draw, as it will be (`checkDraw`). */
export interface TeamDrawCheck {
  /** The Tournament's team size. */
  size: number;
  /** How many teams, and how many people stay out of a whole one. */
  teams: number;
  leftOver: number;
  /** By rating only: the order to send, who is with whom, who stays out, and how many have no rating. */
  byRating: { order: string[]; unrated: number; teams: string[][]; leftOver: string[] } | null;
}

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

  /**
   * Every refusal of a draw that can be known before its write, and the teams these people make in this
   * order: `draw` and `checkDraw`. Everybody in `order` is asked, not only who is dealt: at random the
   * draw deals another order than the check, so whoever stays out here can be on a team there.
   * `draw_teams` asks the drawn, the cap and the seats again under its lock, and has the last word.
   */
  private async dealt(tournamentId: string, order: readonly string[]) {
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
    const { teams, leftOver } = dealTeams(order, size);
    if (teams.length === 0) throw teamDrawTooFew(order.length, size);
    if (await isDrawn(db, tournamentId)) throw teamDrawDrawn();
    const rosters = await pagedReadOrFault('a paged read of the team rosters', () =>
      teamRostersOf(db, { tournamentIds: [tournamentId] }),
    );
    const cap = tournament.max_participants ?? null;
    const inCount = rosters.filter((roster) => roster.outStatus === null).length;
    if (cap !== null && inCount + teams.length > cap) {
      throw teamDrawFull({ inCount, drawn: teams.length, cap });
    }
    const seated = seatedAmong(rosters, order);
    if (seated.length > 0) throw teamDrawSeated(seated);
    const onEvent = await namesOnEvent(db, tournament.event_id, order);
    const gone = order.some((personId) => !onEvent.has(personId));
    if (gone) throw memberRefusal('team_member_gone', {});
    return { tournament, size, teams, leftOver };
  }

  /**
   * What a draw of these people will make, or the refusal it will answer: nothing is written. At random,
   * the counts only: who stays out is dealt after the yes. By rating (the order of the tab's list), the
   * teams too, as nothing is left to chance: `order` is what `draw` then takes, as it is.
   */
  async checkDraw(
    tournamentId: string,
    personIds: readonly string[],
    by: 'random' | 'byRating',
  ): Promise<TeamDrawCheck> {
    const { size, teams, leftOver } = await this.dealt(tournamentId, personIds);
    const counts = { size, teams: teams.length, leftOver: leftOver.length };
    if (by === 'random') return { ...counts, byRating: null };
    const { weapon, ratingsRead, people } = await this.drawCandidates(tournamentId, undefined);
    if (weapon === null) throw teamDrawNoWeapon();
    if (!ratingsRead) throw teamDrawRatingsNotRead();
    const drawn = people.filter((person) => personIds.includes(person.personId));
    // Everybody was free and on the Event when `dealt` read them: who is missing here was deleted, or
    // took a seat, between the two reads. The same check again says which.
    if (drawn.length < personIds.length) throw memberRefusal('team_member_gone', {});
    const order = drawn.map((person) => person.personId);
    const unrated = drawn.filter((person) => person.rating === null).length;
    return { ...counts, byRating: { order, unrated, ...dealTeams(order, size) } };
  }

  async draw(tournamentId: string, dto: DrawTeamsDto, userId: string): Promise<TeamDrawAnswer> {
    const db = this.supabase.service;
    const order =
      dto.mode === 'random' ? shuffledWith(dto.personIds, randomInt(2 ** 31)) : dto.personIds;
    const { tournament, size, teams, leftOver } = await this.dealt(tournamentId, order);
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
