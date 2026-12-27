import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { assertCanManageEvent } from '../../common/auth/event-authz';
import { assertCanManagePerson } from '../../common/auth/person-authz';
import { requireRequestUserId } from '../../common/auth/request-user';
import { presentationTextSchema } from '../../common/presentation-text';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import {
  type PresentationTextChoice,
  PresentationTextsService,
} from './presentation-texts.service';

/** One object and not a union of three: a DTO class cannot extend a union. */
const presentationTextChoiceSchema = z
  .object({
    source: z.enum(['profile', 'hidden', 'event']),
    /** For 'event' alone. Not empty: an organiser who wants no text presses "Hide". */
    text: presentationTextSchema.optional(),
  })
  .strict()
  .refine(({ source, text }) => (source === 'event' ? Boolean(text) : text === undefined), {
    message: "a text goes with the source 'event', and with no other",
    path: ['text'],
  });
export class PresentationTextChoiceDto extends createZodDto(presentationTextChoiceSchema) {}

/** The organiser's hand on the short texts of the big screen (ruling 1825). */
@ApiTags('presentation')
@ApiBearerAuth()
@Controller()
export class PresentationTextsController {
  constructor(
    private readonly texts: PresentationTextsService,
    private readonly supabase: SupabaseService,
    private readonly organizations: OrganizationsService,
  ) {}

  /** Deps in the shape `event-authz` takes. */
  private get authz() {
    return { supabase: this.supabase, orgs: this.organizations };
  }

  /** Not for every member of the club: a profile's text is shown nowhere else before the final. */
  @Get('events/:eventId/presentation-texts')
  @ApiOperation({ summary: "List the big screen texts of an event's fighters" })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async list(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    await assertCanManageEvent(this.authz, eventId, await requireRequestUserId(req, this.supabase));
    return this.texts.list(eventId);
  }

  /** Closed on an archived Event, unlike the Person's own fields: nothing is presented any more. */
  @Put('persons/:id/presentation-text')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Replace or hide a person's big screen text for their event" })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async choose(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PresentationTextChoiceDto,
    @Req() req: FastifyRequest,
  ): Promise<void> {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManagePerson(this.authz, id, userId);
    await this.texts.choose(id, dto as PresentationTextChoice, userId);
  }
}
