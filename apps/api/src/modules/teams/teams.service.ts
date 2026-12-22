import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { TeamMembersAnswer, TeamWire } from '@myclash/types/team-view';
import { entrantKindMismatch } from '../../common/entrant-kind-refusal';
import { PageReadFailed } from '../../common/read-every-row-by-id';
import type { Upload } from '../../common/read-upload';
import { storedKind } from '../events/tournament-kind';
import { storeEventImage } from '../events/event-assets';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { SupabaseService } from '../supabase/supabase.service';
import { writeAcceptanceAudit } from './composition/accept-audit';
import { compositionFor, compositionsOf } from './composition/composition-read';
import { assertCreateSizeFits } from './composition/create-check';
import { judgeMembersSave, type MembersCheck } from './composition/members-check';
import { listForReader, type ContactQuestion } from './composition/withhold';
import {
  expectedRoster,
  memberRows,
  type CreateTeamDto,
  type ReplaceTeamMembersDto,
  type UpdateTeamDto,
} from './dto/teams.dto';
import { runningTeamBouts } from './team-bout-running';
import { teamsUnderCap } from './team-cap';
import { teamRostersOf, teamWireOf, type RosterScope, type TeamRoster } from './team-roster-read';
import { isTeamSizeLocked } from './team-size-lock';
import { pickTeamSlug } from './team-slug';
import { teamBoutRunningRefusal, teamChanged, teamMembersRefusal } from './team-member-refusals';
import {
  isSlugTaken,
  teamDeleteRefusal,
  teamInBouts,
  teamSizeLocked,
  teamWriteRefusal,
  tournamentFull,
} from './team-refusals';
import { databaseFailed } from '../../common/database-failed';

const TEAM_COLUMNS = 'id, tournament_id, name, slug, size, seed, color, logo_url';

interface TeamRow {
  id: string;
  tournament_id: string;
  name: string;
  slug: string;
  size: number;
  seed: number | null;
  color: string | null;
  logo_url: string | null;
}

/**
 * A team as a create or a save answers it: the list's team without its members, verdict or out
 * status (slice 8, Call 98: the screen reads the list again after every write).
 */
export type TeamView = Omit<TeamWire, 'members' | 'unchecked' | 'composition' | 'outStatus'>;

/** The Tournament columns a team create reads. */
interface TournamentRow {
  max_participants: number | null;
  team_default_size: number | null;
  entrant_kind: unknown;
  /** A `size` rule judges the create (slice 7a, Call 4). */
  team_rules: unknown;
}

const toView = (row: TeamRow): TeamView => ({
  id: row.id,
  tournamentId: row.tournament_id,
  name: row.name,
  slug: row.slug,
  size: row.size,
  seed: row.seed,
  color: row.color,
  logoUrl: row.logo_url,
});

/** The Teams list's order: by seed, the unseeded last, then by name. */
function bySeedThenName(a: TeamRoster, b: TeamRoster): number {
  if (a.seed !== b.seed) {
    if (a.seed === null) return 1;
    if (b.seed === null) return -1;
    return a.seed - b.seed;
  }
  return a.name.localeCompare(b.name);
}

/**
 * The teams of a team Tournament: list, create, save, delete, logo. The caller's role is checked
 * on the Tournament of the URL by the controller. That check says nothing about a team id, so
 * every read and write by team id here is scoped to that Tournament too, and answers 404 when the
 * team is not one of its own: an editor of club A must not touch club B's team by its id.
 *
 * A team's status (out or in) is written by `TeamStatusService` alone, never here. Its size is its
 * number of Slots; a member is a named Person on a Slot or a Reserve (slice 1c-2a), written whole
 * by `replaceMembers`.
 */
@Injectable()
export class TeamsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly hemaRatings: HemaRatingsService,
  ) {}

  /**
   * The Tournament's teams with their members and their verdict on its team rules, seeded first by
   * seed, then by name. A women finding reaches only a reader who may read contact fields: `contact`
   * asks, at most once, and only when a team holds one (C12, `listForReader`).
   */
  async list(tournamentId: string, contact: ContactQuestion): Promise<TeamWire[]> {
    const rosters = await this.rosters({ tournamentIds: [tournamentId] });
    const compositions = await compositionsOf(this.supabase.service, rosters);
    const wires = rosters
      .sort(bySeedThenName)
      .map((roster) => teamWireOf(roster, compositionFor(compositions, roster.teamId)));
    return listForReader(wires, contact);
  }

  /**
   * The cap is `tournaments.max_participants`, counted over the Tournament's teams still in before
   * the insert: an out team frees its place (ruling 1366, `teamsUnderCap`). N creates at once can
   * all pass the count and overrun the cap by N − 1: the count-then-insert race the Registrations
   * accept (`registrations.service.ts`, `assertCapacityForCreate`). Named, accepted.
   *
   * Two names that slug alike ("Lyon Blades", "Lyon-Blades"), saved at once, can also pick the
   * same slug: the second insert is refused by `teams_tournament_slug_key`. That insert reads the
   * slugs again and tries once more, with the slug the other team left free. A third save at the
   * same moment that loses twice answers the 400 `database_refused`.
   */
  async create(tournamentId: string, dto: CreateTeamDto): Promise<TeamView> {
    const tournament = await this.tournamentOf(tournamentId);
    // An individual Tournament takes no team. Said first, as a Pool seat says it
    // (`assertSeatFitsKind`): its missing team size is not the cause.
    if (storedKind(tournament.entrant_kind) !== 'team') throw entrantKindMismatch();
    const { slugs, inCount } = await teamsUnderCap(this.supabase.service, tournamentId);
    const cap = tournament.max_participants;
    if (cap != null && inCount >= cap) throw tournamentFull(inCount, cap);
    const size = dto.size ?? tournament.team_default_size;
    if (size == null) {
      throw new BadRequestException({
        code: 'team_size_required',
        message: 'This Tournament has no default team size: send a size.',
      });
    }
    assertCreateSizeFits(tournament.team_rules, size);

    const row = {
      tournament_id: tournamentId,
      name: dto.name,
      size,
      color: dto.color ?? null,
      seed: dto.seed ?? null,
    };
    let written = await this.insertTeam({ ...row, slug: pickTeamSlug(dto.name, new Set(slugs)) });
    if (written.error && isSlugTaken(written.error)) {
      const now = await teamsUnderCap(this.supabase.service, tournamentId);
      written = await this.insertTeam({ ...row, slug: pickTeamSlug(dto.name, new Set(now.slugs)) });
    }
    // A Tournament made individual since the read above: the kind trigger (0281) refuses it.
    if (written.error) throw teamWriteRefusal(written.error);
    return toView(written.data as TeamRow);
  }

  private async insertTeam(row: Record<string, unknown>) {
    return this.supabase.service.from('teams').insert(row).select(TEAM_COLUMNS).single();
  }

  /**
   * The slug is kept on a rename: it was the team's address when it was made. The size is not
   * here: it changes with the members (`replaceMembers`).
   */
  async update(tournamentId: string, teamId: string, dto: UpdateTeamDto): Promise<TeamView> {
    await this.teamOf(tournamentId, teamId);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (dto.name !== undefined) patch['name'] = dto.name;
    if (dto.color !== undefined) patch['color'] = dto.color;
    if (dto.seed !== undefined) patch['seed'] = dto.seed;
    if (dto.logoUrl !== undefined) patch['logo_url'] = dto.logoUrl;

    const { data, error } = await this.supabase.service
      .from('teams')
      .update(patch)
      .eq('id', teamId)
      .eq('tournament_id', tournamentId)
      .select(TEAM_COLUMNS)
      .maybeSingle();
    if (error) throw teamWriteRefusal(error);
    if (!data) throw new NotFoundException(`Team ${teamId} not found`);
    return toView(data as TeamRow);
  }

  /**
   * The team's whole roster and size, in one database call (0291 `replace_team_members`, slice
   * 1c-2a calls 2 to 5): it locks the team, refuses by name, then replaces the live members.
   *
   * THE RACE of two saves from one read: `expected`, the roster the caller read, is compared under
   * that lock (0342), and a stale save is a 409 `team_changed`. One case is asked here, before the
   * size lock: the caller read another size and sends that one back. Told "its size cannot change"
   * they would never learn that somebody else changed it.
   *
   * Refused here first: a size change once a bout of the team has started (`team_size_locked`),
   * and any change while one runs (`team_bout_running`). Both read the bouts, then write: a bout
   * started between the two keeps the change. Named, not locked: Start does not lock the team. No
   * pad names a member's row yet (slice 2b makes it): one that then holds the old ones will name a
   * retired row of the team, which a stamp takes (ruling 1183). Referee rule 8 reads them afresh at
   * each assignment.
   *
   * Then the roster is judged against the Tournament's team rules (slice 7a, Call 18,
   * `judgeMembersSave`): a rule that breaks and is not accepted is a 409 `team_composition`. The
   * ratings it takes and the acceptances the body asks for ride in the same call as the roster;
   * an acceptance then writes the audit line "Accept as it is" writes (Call 45, best effort).
   * The answer is judged on the rules the check read (Call 43): rules saved between the check and
   * the answer show at the next read of the Teams list (the plan's race 6).
   */
  async replaceMembers(
    tournamentId: string,
    teamId: string,
    dto: ReplaceTeamMembersDto,
    userId: string,
  ): Promise<TeamMembersAnswer> {
    const team = await this.teamOf(tournamentId, teamId);
    const db = this.supabase.service;
    if (dto.expected.size !== team.size && dto.size !== team.size) throw teamChanged();
    if (dto.size !== team.size && (await isTeamSizeLocked(db, teamId))) throw teamSizeLocked();
    if ((await runningTeamBouts(db, [teamId])).length > 0) throw teamBoutRunningRefusal();
    const check = await judgeMembersSave(
      { db, ratings: this.hemaRatings },
      { tournamentId, team, dto, userId },
    );

    const members = memberRows(dto);
    const { error } = await db.rpc('replace_team_members', {
      p_team_id: teamId,
      p_size: dto.size,
      p_members: members,
      p_ratings: check.ratings,
      p_accepts: check.accepts,
      p_expected: expectedRoster(dto),
    });
    if (error) {
      const personIds = members.map((member) => member.person_id);
      throw await teamMembersRefusal({ db, tournamentId, teamId, personIds }, error);
    }
    if (check.accepts.length > 0) {
      await writeAcceptanceAudit(db, {
        actorUserId: userId,
        tournamentId,
        teamId,
        teamName: team.name,
        kinds: check.accepts.map((sent) => sent.kind),
      });
    }
    return this.membersAnswer(tournamentId, teamId, check);
  }

  /**
   * The team as read after a members write, judged on the Tournament the check read (Call 43): one
   * Tournament read per save.
   */
  private async membersAnswer(
    tournamentId: string,
    teamId: string,
    check: MembersCheck,
  ): Promise<TeamMembersAnswer> {
    const [saved] = await this.rosters({ teamIds: [teamId] });
    if (!saved) throw new NotFoundException(`Team ${teamId} not found`);
    const compositions = await compositionsOf(
      this.supabase.service,
      [saved],
      new Map([[tournamentId, check.tournament]]),
    );
    return {
      ...teamWireOf(saved, compositionFor(compositions, teamId)),
      ratingsNotRead: check.ratingsNotRead,
    };
  }

  /** A team in a Pool with no bout leaves its Pool by cascade (`pool_members`, 0282). */
  async remove(tournamentId: string, teamId: string): Promise<void> {
    await this.teamOf(tournamentId, teamId);
    if (await this.isNamedByBoutOrSlot(teamId)) throw teamInBouts();
    const { error } = await this.supabase.service
      .from('teams')
      .delete()
      .eq('id', teamId)
      .eq('tournament_id', tournamentId);
    if (error) throw teamDeleteRefusal(error);
  }

  /**
   * A team's logo, stored as a Tournament's (`storeEventImage`): the public `event-assets`
   * bucket, PNG, JPEG or WebP up to 10 MB, under `teams/{id}/`.
   */
  async uploadLogo(tournamentId: string, teamId: string, file: Upload): Promise<{ url: string }> {
    await this.teamOf(tournamentId, teamId);
    const url = await storeEventImage(this.supabase.service.storage, `teams/${teamId}`, file);

    const { data, error } = await this.supabase.service
      .from('teams')
      .update({ logo_url: url, updated_at: new Date().toISOString() })
      .eq('id', teamId)
      .eq('tournament_id', tournamentId)
      .select('id')
      .maybeSingle();
    if (error) throw databaseFailed('the write of teams', error);
    if (!data) throw new NotFoundException(`Team ${teamId} not found`);
    return { url };
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  /** The rosters (`teamRostersOf`); a failed page is what `databaseFailed` answers. */
  private async rosters(scope: RosterScope) {
    try {
      return await teamRostersOf(this.supabase.service, scope);
    } catch (err) {
      if (err instanceof PageReadFailed)
        throw databaseFailed('a paged read of the team rosters', err);
      throw err;
    }
  }

  private async tournamentOf(tournamentId: string): Promise<TournamentRow> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('max_participants, team_default_size, entrant_kind, team_rules')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    if (!data) throw new NotFoundException(`Tournament ${tournamentId} not found`);
    return data as TournamentRow;
  }

  /** The team, when it is one of the Tournament's; else 404. */
  private async teamOf(tournamentId: string, teamId: string): Promise<TeamRow> {
    const { data, error } = await this.supabase.service
      .from('teams')
      .select(TEAM_COLUMNS)
      .eq('id', teamId)
      .eq('tournament_id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of teams', error);
    if (!data) throw new NotFoundException(`Team ${teamId} not found`);
    return data as TeamRow;
  }

  /**
   * Whether any bout names the team, in any status (its key refuses the delete at commit), or a
   * bracket slot holds it. A slot's key is `ON DELETE SET NULL` (0282) and a bye slot has no bout,
   * so without the slot read the team would leave the bracket with no word (call 15).
   *
   * THE RACE, accepted: the slot read and the delete are two statements. A populate or a slot
   * override that runs between them places the team after the read said "no slot". The delete
   * then succeeds, and the slot's `ON DELETE SET NULL` empties that side with no word. A bout
   * does not have this gap: its key refuses the delete at commit (`teamDeleteRefusal`). Accepted
   * because the window is two round trips wide (an organiser's delete against an organiser's
   * populate or override, or the auto-populate after the last Pool bout), and a Fighter's delete
   * has the same shape: it reads, then deletes, and its slot key nulls out too
   * (`assignments.service.ts`, `forceDeleteRegistration`). The emptied side shows on the bracket,
   * and a reseed or a slot override fills it again.
   */
  private async isNamedByBoutOrSlot(teamId: string): Promise<boolean> {
    const bouts = await this.supabase.service
      .from('matches')
      .select('id')
      .or(`red_team_id.eq.${teamId},blue_team_id.eq.${teamId}`)
      .limit(1);
    if (bouts.error) throw databaseFailed('the read of matches', bouts.error);
    if ((bouts.data ?? []).length > 0) return true;

    const slots = await this.supabase.service
      .from('bracket_slots')
      .select('id')
      .or(`team_a_id.eq.${teamId},team_b_id.eq.${teamId}`)
      .limit(1);
    if (slots.error) throw databaseFailed('the read of bracket_slots', slots.error);
    return (slots.data ?? []).length > 0;
  }
}
