import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { BoutScorers } from '@myclash/types/public-team';
import type { FastifyRequest } from 'fastify';
import { matchVisibility, publicReader } from '../../common/auth/competition-visibility';
import { Public } from '../../common/auth/public.decorator';
import { databaseFailed } from '../../common/database-failed';
import { PUBLIC_LIVE_READ_THROTTLE } from '../../common/throttling/throttle-profiles';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { fighterSlugsOf } from '../teams/team-member-links';
import { BOUT_RULES } from './bout-rules';
import { duelListOfBout } from './duel-list-read';
// Value import, not `import type`: Nest needs the runtime class for DI metadata.
import { ScoringService } from './scoring.service';
import { scorerNamesOf, stampedSlotIds } from './team-scorer-names';
import { boutScorersOf } from './team-scorers';

/** The bout's teams, and what a series of duels is listed by: its rules, its phase, its seats. */
const SCORERS_BOUT_SELECT = `red_team_id, blue_team_id, match_number_label, phases(type), red_team:teams!matches_red_team_id_fkey(size), blue_team:teams!matches_blue_team_id_fkey(size), ${BOUT_RULES}`;

/**
 * "Who scored" for a team bout (slice 4 plan, call 15): asked once at the end of a bout, by the bout
 * page and the TV, never in a live loop. Worked out from the Exchanges at each ask; nothing stored.
 */
@ApiTags('matches')
@Controller()
export class TeamScorersController {
  constructor(
    private readonly scoring: ScoringService,
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  @Public()
  @Throttle(PUBLIC_LIVE_READ_THROTTLE)
  @Get('matches/:id/team-scorers')
  @ApiOperation({ summary: 'Public who scored for each team of a team bout' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async teamScorers(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ): Promise<BoutScorers> {
    // A hidden bout answers as an unknown one, as the TV's (rulings 81-83, 89).
    const deps = { supabase: this.supabase, orgs: this.orgs };
    const visibility = await matchVisibility(deps, id, publicReader(req));
    if (visibility === 'refused') throw new NotFoundException('Match not found');
    // An unknown bout, an individual one, or one with a side not known yet has no answer, and no
    // scorer runs for it (`matchVisibility` answers an unknown bout `public`).
    const db = this.supabase.service;
    const { data, error } = await db
      .from('matches')
      .select(SCORERS_BOUT_SELECT)
      .eq('id', id)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    const bout = data as Record<string, unknown> | null;
    if (!bout?.['red_team_id'] || !bout['blue_team_id']) {
      throw new NotFoundException('Match not found');
    }
    // Gone between the two reads: never an empty answer that looks true.
    const [sheet] = await this.scoring.pricedSheets([id]);
    if (!sheet) throw new NotFoundException('Match not found');
    const names = await scorerNamesOf(db, [sheet]);
    // Each row's link to its member's fighter page, where that page answers (call 19).
    const slugs = await fighterSlugsOf(this.supabase, stampedSlotIds([sheet]));
    return boutScorersOf(sheet, names, slugs, await duelListOfBout(db, bout, sheet));
  }
}
