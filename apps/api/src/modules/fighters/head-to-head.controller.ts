import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { HeadToHead } from '@myclash/types/head-to-head';
import type { FastifyRequest } from 'fastify';
import { canReadMatch, publicReader } from '../../common/auth/competition-visibility';
import { Public } from '../../common/auth/public.decorator';
import { PUBLIC_LIVE_READ_THROTTLE } from '../../common/throttling/throttle-profiles';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { HeadToHeadService } from './head-to-head.service';

/** "Have these two met before, and who won?" (rulings 1740, 1741), for a bout's public page and a history. */
@ApiTags('fighters')
@Controller()
export class HeadToHeadController {
  constructor(
    private readonly headToHead: HeadToHeadService,
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  /** A hidden bout answers as an unknown one, as the bout's other public reads (rulings 81-83). */
  @Public()
  @Throttle(PUBLIC_LIVE_READ_THROTTLE)
  @Get('matches/:id/head-to-head')
  @ApiOperation({ summary: 'Public bouts between the two Fighters of a bout' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async ofBout(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ): Promise<HeadToHead> {
    const deps = { supabase: this.supabase, orgs: this.orgs };
    if (!(await canReadMatch(deps, id, publicReader(req)))) {
      throw new NotFoundException('Match not found');
    }
    return this.headToHead.ofBout(id);
  }

  /** On the API's own limit: one answer is many reads, and one reader opens one at a time. */
  @Public()
  @Get('fighters/:slug/versus/:otherSlug')
  @ApiOperation({ summary: 'Public bouts between two Fighters' })
  async ofFighters(
    @Param('slug') slug: string,
    @Param('otherSlug') otherSlug: string,
  ): Promise<HeadToHead> {
    return this.headToHead.ofFighters(slug, otherSlug);
  }
}
