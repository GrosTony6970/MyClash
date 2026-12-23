import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { getActorId, getPlatformRole } from '../../common/auth/actor';
import { PlatformRoleGuard } from './guards/platform-role.guard';
import { NotificationsSummaryService } from './notifications-summary.service';

@ApiTags('super-admin')
@ApiBearerAuth()
@UseGuards(PlatformRoleGuard)
@Controller('admin/notifications')
export class NotificationsSummaryController {
  constructor(private readonly summary: NotificationsSummaryService) {}

  @Get('summary')
  @ApiOperation({
    summary:
      'Aggregated pending-attention counts for the super-admin notification bell + sidebar badge',
  })
  async getSummary(@Req() req: FastifyRequest) {
    return this.summary.getSummary({ userId: getActorId(req), role: getPlatformRole(req) });
  }
}
