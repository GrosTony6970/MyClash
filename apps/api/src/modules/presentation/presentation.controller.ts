import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Presentation } from '@myclash/types/presentation';
import type { FastifyRequest } from 'fastify';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { canReadMatch, publicReader } from '../../common/auth/competition-visibility';
import { Public } from '../../common/auth/public.decorator';
import { PUBLIC_LIVE_READ_THROTTLE } from '../../common/throttling/throttle-profiles';
import { matchNotFound } from '../matches/pad-refusals';
import { OrganizationsService } from '../organizations/organizations.service';
import { StaffService } from '../staff/staff.service';
import { SupabaseService } from '../supabase/supabase.service';
import { PresentationContentService } from './presentation-content.service';
import { PresentationStepService } from './presentation-step.service';

/** The step the table wants on the screen, never "one more": 1 red, 2 blue, 3 both, 4 the comparison. */
const pressPresentationStepSchema = z
  .object({
    /** Null: "Stop", back to the scoreboard. */
    step: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).nullable(),
  })
  .strict();
export class PressPresentationStepDto extends createZodDto(pressPresentationStepSchema) {}

/** The presentation of a bout's two sides on the big screen, before its start (ruling 1822). */
@ApiTags('presentation')
@Controller()
export class PresentationController {
  constructor(
    private readonly steps: PresentationStepService,
    private readonly staff: StaffService,
    private readonly content: PresentationContentService,
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  /**
   * What the TVs draw of the two sides, with no login (ruling 1826). A hidden bout answers as an unknown
   * one, as the display's own read does (rulings 81-83). Every screen of a hall shares one address, so
   * it has their limit.
   */
  @Public()
  @Throttle(PUBLIC_LIVE_READ_THROTTLE)
  @Get('matches/:id/presentation')
  @ApiOperation({ summary: 'What the big screen says of the two sides of a presented match' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async presentation(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ): Promise<Presentation> {
    const deps = { supabase: this.supabase, orgs: this.orgs };
    if (!(await canReadMatch(deps, id, publicReader(req)))) throw matchNotFound();
    return this.content.ofBout(id);
  }

  /**
   * Who may score the bout presses, and an over Event refuses: the pad never keeps this press for
   * later (ruling 1830), so no late one has to be told from a new one.
   */
  @ApiBearerAuth()
  @Post('matches/:id/presentation-step')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Show a step of the presentation of a match on its TVs, or stop it' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async pressStep(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PressPresentationStepDto,
    @Req() req: FastifyRequest,
  ) {
    await this.staff.authorizeMatchScoring(req, id);
    return this.steps.press(id, dto.step);
  }
}
