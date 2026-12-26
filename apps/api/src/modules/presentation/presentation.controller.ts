import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { StaffService } from '../staff/staff.service';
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
@ApiBearerAuth()
@Controller()
export class PresentationController {
  constructor(
    private readonly steps: PresentationStepService,
    private readonly staff: StaffService,
  ) {}

  /**
   * Who may score the bout presses, and an over Event refuses: the pad never keeps this press for
   * later (ruling 1830), so no late one has to be told from a new one.
   */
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
