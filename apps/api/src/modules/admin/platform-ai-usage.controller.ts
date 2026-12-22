import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AIUsageService } from '../ai-usage/ai-usage.service';
import { PlatformRoleGuard } from './guards/platform-role.guard';
import { QueryValue, queryText } from '../../common/query-value';

/** Platform-wide AI consumption rollup for the super-admin dashboard. */
@ApiTags('super-admin')
@ApiBearerAuth()
@UseGuards(PlatformRoleGuard)
@Controller('admin/ai-usage')
export class PlatformAIUsageController {
  constructor(private readonly usage: AIUsageService) {}

  @Get('summary')
  @ApiOperation({ summary: 'Global AI consumption rollup + per-org breakdown' })
  async summary(
    @Query('from', QueryValue(queryText(40))) from?: string,
    @Query('to', QueryValue(queryText(40))) to?: string,
  ) {
    return this.usage.getPlatformUsageRollup(from, to);
  }
}
