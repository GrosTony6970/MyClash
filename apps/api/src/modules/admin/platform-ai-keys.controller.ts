import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { CreateAiKeyDto, UpdateAiKeyDto } from '../ai-providers/dto/ai-key.dto';
import { PlatformRoleGuard } from './guards/platform-role.guard';
import { PlatformRole } from './guards/platform-role.decorator';
import { ModelSyncService } from './model-sync.service';
import { PlatformAISettingsService } from './platform-ai-settings.service';
import { getActorId } from '../../common/auth/actor';
import { SupabaseService } from '../supabase/supabase.service';
import { auditPlatformAction } from './platform-audit';

/** Multi-key management for the shared super-admin AI keys. */
@ApiTags('super-admin')
@ApiBearerAuth()
@UseGuards(PlatformRoleGuard)
@PlatformRole('super_admin')
@Controller('admin/ai-keys')
export class PlatformAIKeysController {
  constructor(
    private readonly settings: PlatformAISettingsService,
    private readonly modelSync: ModelSyncService,
    private readonly supabase: SupabaseService,
  ) {}

  /** Which key, and what of it changed. Never the secret, nor a part of it. */
  private audit(req: FastifyRequest, action: string, id: string, payload: Record<string, unknown>) {
    return auditPlatformAction(this.supabase, {
      actorUserId: getActorId(req),
      action,
      entityType: 'platform_ai_key',
      entityId: id,
      payload,
    });
  }

  @Get()
  @ApiOperation({ summary: 'List super-admin AI keys (masked, with month-to-date spend)' })
  list() {
    return this.settings.listKeys();
  }

  @Post()
  @ApiOperation({ summary: 'Add a super-admin AI key' })
  async create(@Body() dto: CreateAiKeyDto, @Req() req: FastifyRequest) {
    const key = await this.settings.createKey(dto, getActorId(req));
    await this.audit(req, 'platform_ai_key.create', key.id, {
      provider: key.provider,
      label: key.label,
    });
    return key;
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a super-admin AI key (key optional — blank keeps current)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAiKeyDto,
    @Req() req: FastifyRequest,
  ) {
    const key = await this.settings.updateKey(id, dto);
    const { apiKey, ...changed } = dto;
    await this.audit(req, 'platform_ai_key.update', id, {
      ...changed,
      secretReplaced: Boolean(apiKey),
    });
    return key;
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a super-admin AI key' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    await this.settings.deleteKey(id);
    await this.audit(req, 'platform_ai_key.delete', id, {});
  }

  @Post(':id/activate')
  @ApiOperation({ summary: 'Make this key the active super-admin AI key' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async activate(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    await this.settings.activateKey(id);
    await this.audit(req, 'platform_ai_key.activate', id, {});
    return this.settings.listKeys();
  }

  @Post(':id/model-sync')
  @HttpCode(200)
  @ApiOperation({ summary: "Diff the registry against this key's provider live models" })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  modelSyncForKey(@Param('id', ParseUUIDPipe) id: string) {
    return this.modelSync.diff({ keyId: id });
  }
}
