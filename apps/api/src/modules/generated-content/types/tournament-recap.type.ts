import { Injectable, NotFoundException } from '@nestjs/common';
import { canReadTournament, type PublicReader } from '../../../common/auth/competition-visibility';
import { EventsService } from '../../events/events.service';
import { OrganizationsService } from '../../organizations/organizations.service';
import { SupabaseService } from '../../supabase/supabase.service';
// Value import ON PURPOSE: `import type` erases the DI metadata Nest needs.
import { TournamentPlacementService } from '../../tournament-placement/tournament-placement.service';
import type { ContentTypeDef, GenScope } from '../content-type.interface';
import { databaseFailed } from '../../../common/database-failed';

interface TournamentRow {
  id: string;
  name: string;
  weapon: string | null;
  ruleset_code: string | null;
  event_id: string;
  slug: string;
  events: { slug: string; organization_id: string } | null;
}

/** AI recap of a completed tournament — grounded in the public standings + podium. */
@Injectable()
export class TournamentRecapType implements ContentTypeDef {
  readonly contentType = 'tournament_recap';
  readonly entityType = 'tournament';
  readonly keySource = 'org' as const;
  readonly canPublish = true;

  constructor(
    private readonly supabase: SupabaseService,
    private readonly events: EventsService,
    private readonly orgs: OrganizationsService,
    private readonly placement: TournamentPlacementService,
  ) {}

  private async loadTournament(tournamentId: string): Promise<TournamentRow> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id, name, weapon, ruleset_code, event_id, slug, events(slug, organization_id)')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    if (!data) throw new NotFoundException(`Tournament ${tournamentId} not found`);
    return data as unknown as TournamentRow;
  }

  async resolveScope(entityId: string): Promise<GenScope> {
    const t = await this.loadTournament(entityId);
    if (!t.events?.organization_id)
      throw new NotFoundException('Tournament organization not found');
    return { orgId: t.events.organization_id, eventId: t.event_id };
  }

  /** A recap is read like its Tournament: a hidden one only by an insider (rulings 81-83). */
  isPubliclyReadable(entityId: string, reader: PublicReader): Promise<boolean> {
    return canReadTournament({ supabase: this.supabase, orgs: this.orgs }, entityId, reader);
  }

  async assertAccess(entityId: string, userId: string): Promise<void> {
    const t = await this.loadTournament(entityId);
    if (!t.events?.organization_id)
      throw new NotFoundException('Tournament organization not found');
    await this.orgs.assertOrgRole(t.events.organization_id, userId, 'admin');
  }

  async buildContext(
    entityId: string,
    _locale: string,
    userId: string,
  ): Promise<Record<string, unknown>> {
    const t = await this.loadTournament(entityId);
    if (!t.events?.slug) throw new NotFoundException('Tournament event not found');
    // Reuse the tested public assembly; its bracketSlots are the slots the public
    // read declares (`BracketSlotWire`), so a team's podium names the team.
    // The caller `assertAccess` just proved to be an org admin — that assembly
    // hides an unannounced event from non-members, and a recap is exactly the
    // thing an organiser writes before publishing.
    const standings = await this.events.getPublicTournamentStandings(t.events.slug, t.slug, {
      userId,
      staff: null,
    });
    const header = standings.tournament as Record<string, unknown>;
    // The podium is the final ranking's (the one owner of the final places), with the Pool
    // standings: from the bracket alone, two semi-final losers with no bronze bout were parted by
    // their names. A Tournament not published yet sends no bracket and no shape: no podium.
    const ranking =
      'phaseType' in standings ? (await this.placement.getFinalRanking(t.id)).entries : [];
    const podium = ranking
      .filter((e) => e.place <= 4)
      .map((e) => ({ place: e.place, fighter: e.fighterName, club: e.clubAbbrev ?? null }));
    return {
      tournament: t.name,
      weapon: t.weapon,
      ruleset: t.ruleset_code,
      participantCount: header['participantCount'] ?? 0,
      completedMatchCount: header['completedMatchCount'] ?? 0,
      poolCount: header['poolCount'] ?? 0,
      podium,
    };
  }

  systemPrompt(locale: string): string {
    return [
      'You write a short, engaging recap of a completed HEMA (historical fencing) tournament.',
      'You are given a JSON object of FACTS. Use ONLY those facts — never invent fighters, clubs, scores, or results.',
      'Lead with the champion, then the rest of the podium; mention the scale (participants, matches) and the weapon.',
      'Keep it to 2-4 short paragraphs, warm and factual. No headings, no markdown tables.',
      `Write in this language (ISO code): ${locale}.`,
    ].join('\n');
  }
}
