import { Controller, Get, Header, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { getActorId } from '../../common/auth/actor';
import { AdminAuditLogService } from './admin-audit-log.service';
import { ListAuditLogQueryDto } from './dto/admin-audit-log.dto';
import { PlatformRoleGuard } from './guards/platform-role.guard';
import { PlatformRole } from './guards/platform-role.decorator';

@ApiTags('super-admin')
@ApiBearerAuth()
@UseGuards(PlatformRoleGuard)
@Controller('admin/audit-log')
export class AuditLogAdminController {
  constructor(private readonly service: AdminAuditLogService) {}

  @Get()
  @ApiOperation({ summary: 'List audit log entries (super admin)' })
  async list(@Query() query: ListAuditLogQueryDto) {
    return this.service.list(query);
  }

  @Get('export.csv')
  @PlatformRole('super_admin')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="audit-log.csv"')
  @ApiOperation({ summary: 'Export audit log entries as CSV (super admin)' })
  async exportCsv(@Query() query: ListAuditLogQueryDto, @Req() req: FastifyRequest) {
    return this.service.exportCsv(query, getActorId(req));
  }
}
