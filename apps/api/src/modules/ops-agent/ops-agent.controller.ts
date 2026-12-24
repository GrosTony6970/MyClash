import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  ADMIN_READ_THROTTLE,
  AGENT_ACTION_THROTTLE,
} from '../../common/throttling/throttle-profiles';
import { AdminBackupsService } from '../admin/backups.service';
import type { HostInfoResponseDto } from '../admin/dto/host-info.dto';
import type { RuntimeHealthResponseDto } from '../admin/dto/runtime-health.dto';
import {
  OpsAgentTraceReader,
  type AgentWatcherReading,
} from '../admin/runtime-health/agent-trace-reader';
import type { TlsStatusResponseDto } from '../admin/dto/tls-status.dto';
import { AdminHostInfoService } from '../admin/host-info.service';
import { AdminRuntimeHealthService } from '../admin/runtime-health.service';
import { RuntimeHealthAlertSettingsService } from '../admin/runtime-health-alert-settings.service';
import {
  RETENTION_DAYS,
  RuntimeHealthSamplesService,
} from '../admin/runtime-health-samples.service';
import {
  AdminSystemActionsService,
  componentKeyForService,
  type ContainersResult,
} from '../admin/system-actions.service';
import { AdminSystemVersionsService } from '../admin/system-versions.service';
import { AdminTlsStatusService } from '../admin/tls-status.service';
import { AgentActor } from './agent-actor.decorator';
import { AgentDoor } from './agent-door.decorator';
import { AgentActivityService } from './agent-activity.service';
import { AgentCiService } from './agent-ci.service';
import { AgentEventsLiveService } from './agent-events-live.service';
import { AgentLogsService } from './agent-logs.service';
import { AgentServerService } from './agent-server.service';
import { AgentTrafficService } from './agent-traffic.service';
import { AgentWaitingService } from './agent-waiting.service';
import {
  AgentContainerActionParamDto,
  type AgentActionResultDto,
  type AgentBackupStartedDto,
} from './dto/agent-actions.dto';
import type { AgentEventsLiveDto } from './dto/agent-events-live.dto';
import { AgentLogParamDto, AgentLogQueryDto, type AgentLogDto } from './dto/agent-logs.dto';
import {
  maskActionResult,
  maskBackupStarted,
  maskBackups,
  maskContainerDetail,
  maskHealthHistory,
  maskVersions,
  withoutErrorText,
  type AgentBackupStatusDto,
  type AgentContainerDetailDto,
  type AgentHealthHistoryDto,
  type AgentVersionsDto,
} from './mask';
import type { AgentActivityDto } from './mask-activity';
import { maskBackupHistory, type AgentBackupHistoryDto } from './mask-backup-history';
import type { AgentCiDto } from './mask-ci';
import type { AgentServerDto } from './mask-server';
import type { AgentTrafficDto } from './mask-traffic';
import type { AgentWaitingDto } from './mask-waiting';

/**
 * The ops agent's door: sixteen reads and four actions (the ops agent's design, section 2). Only the agent key opens
 * it (`AgentDoor`). Five read the platform's health; their error texts are withheld
 * (`withoutErrorText`, ruling 870). Three read the containers: their state; their detail (network
 * addresses, ports, CPU, memory, restarts, copied field by field, ruling 1026); and the last lines of
 * one container's log, every line scrubbed (`scrubForAgent`: no address or phone, an IP address
 * cut in half, ruling 868), and never the log of `db` or `supabase-meta` (ruling 869). One read
 * gives the monitor's readings of the last 7 days (the ops dashboard's History, slice 4), copied
 * field by field, with only the eight limit numbers of the alert settings (ruling 1043): the
 * settings also list the email addresses of the people who receive alerts, and those never pass.
 * One gives the recorded backups and what each set holds (its Backups page, slice 5), without a
 * file name or an error text. Two serve its Activity and CI pages (slice 6): how much MyClash is
 * used, as numbers only, and the CI runs of `main` and of the commit production runs. One serves its
 * Decisions page and the morning email (slice 7): how many wait for a decision in each list, and since
 * when. One reads the server under the containers
 * (slice 9): what waits on it, and the accounts that signed in over SSH. That is the one place where
 * the door names a login of the server (ruling 1624; `maskVersions` hides who deployed). One says how
 * busy MyClash was and whether the server coped (slice 8): requests counted by site and hour, never
 * people, no address and no path. One read says whether an Event is live (rulings 882, 883). The actions (slice 4) restart or start one
 * listed container, never stop it; run a backup; renew the certificates; free disk space (slice
 * 4b: the build cache and the dangling images, ruling 884). Each writes its audit
 * row under the key's own account (`AgentActor`), and answers no shell output or error text.
 */
/** The door's health read: the snapshot, and when the worker last pinged the outside watcher. */
interface AgentRuntimeHealthDto extends RuntimeHealthResponseDto {
  agentWatcher: AgentWatcherReading;
}

@ApiTags('ops-agent')
@Controller('ops-agent')
@AgentDoor()
@Throttle(ADMIN_READ_THROTTLE)
export class OpsAgentController {
  constructor(
    private readonly runtime: AdminRuntimeHealthService,
    private readonly hostInfo: AdminHostInfoService,
    private readonly systemVersions: AdminSystemVersionsService,
    private readonly backupsService: AdminBackupsService,
    private readonly tlsStatus: AdminTlsStatusService,
    private readonly agentLogs: AgentLogsService,
    private readonly eventsLiveService: AgentEventsLiveService,
    private readonly systemActions: AdminSystemActionsService,
    private readonly agentTraces: OpsAgentTraceReader,
    private readonly samples: RuntimeHealthSamplesService,
    private readonly alertSettings: RuntimeHealthAlertSettingsService,
    private readonly agentActivity: AgentActivityService,
    private readonly agentCi: AgentCiService,
    private readonly agentWaiting: AgentWaitingService,
    private readonly agentServer: AgentServerService,
    private readonly agentTraffic: AgentTrafficService,
  ) {}

  @Get('runtime-health')
  @ApiOperation({
    summary:
      'Runtime health of the database, Redis, queues, disk, photo storage and containers, and the worker last ping',
  })
  async runtimeHealth(): Promise<AgentRuntimeHealthDto> {
    // Ruling 904: a silent run waits until the worker has pinged the outside watcher again.
    const [health, agentWatcher] = await Promise.all([
      this.runtime.collect(),
      this.agentTraces.readWatcher(),
    ]);
    return withoutErrorText({ ...health, agentWatcher });
  }

  @Get('host')
  @ApiOperation({ summary: 'Host facts: OS, kernel, Docker, CPU, memory and disk' })
  async host(): Promise<HostInfoResponseDto> {
    return withoutErrorText(await this.hostInfo.collect());
  }

  @Get('versions')
  @ApiOperation({ summary: 'Component versions and the last deploy, without who deployed' })
  async versions(): Promise<AgentVersionsDto> {
    return maskVersions(await this.systemVersions.getSystemVersions());
  }

  @Get('backups')
  @ApiOperation({ summary: 'Backup state, without shell output or error text' })
  async backups(): Promise<AgentBackupStatusDto> {
    return maskBackups(await this.backupsService.getStatus());
  }

  @Get('backup-history')
  @ApiOperation({
    summary: 'The backup schedule, the recorded backups and what each backup set holds',
  })
  async backupHistory(): Promise<AgentBackupHistoryDto> {
    return maskBackupHistory(await this.backupsService.getHistory());
  }

  @Get('tls')
  @ApiOperation({ summary: 'Certificate state of every public host' })
  async tls(): Promise<TlsStatusResponseDto> {
    return withoutErrorText(await this.tlsStatus.probeAll());
  }

  @Get('containers')
  @ApiOperation({ summary: 'The state of every container of the stack, stopped ones included' })
  containers(): Promise<ContainersResult> {
    return this.systemActions.getContainers();
  }

  @Get('container-detail')
  @ApiOperation({
    summary:
      "Each container's network addresses, published ports, CPU, memory, restarts and start time, and Docker's disk",
  })
  async containerDetail(): Promise<AgentContainerDetailDto> {
    return maskContainerDetail(await this.systemActions.getContainerDetail());
  }

  @Get('health-history')
  @ApiOperation({
    summary:
      "The monitor's readings of the last 7 days and the eight alert limits, never who receives the alerts",
  })
  async healthHistory(): Promise<AgentHealthHistoryDto> {
    const [series, settings] = await Promise.all([
      this.samples.getSeries(RETENTION_DAYS * 24),
      this.alertSettings.getSettings(),
    ]);
    return maskHealthHistory(series, settings);
  }

  @Get('activity')
  @ApiOperation({
    summary: 'How much MyClash is used: numbers for the last 12 weeks, never a name',
  })
  activity(): Promise<AgentActivityDto> {
    return this.agentActivity.read();
  }

  @Get('ci')
  @ApiOperation({ summary: 'The CI runs of main and of the commit production runs' })
  ci(): Promise<AgentCiDto> {
    return this.agentCi.read();
  }

  @Get('waiting')
  @ApiOperation({
    summary: 'How many wait for a decision in each list, and since when: never a name',
  })
  waiting(): Promise<AgentWaitingDto> {
    return this.agentWaiting.read();
  }

  @Get('server')
  @ApiOperation({
    summary:
      'The server: load, memory, restart, updates, and who signed in over SSH, with half an address',
  })
  server(): Promise<AgentServerDto> {
    return this.agentServer.read();
  }

  @Get('traffic')
  @ApiOperation({
    summary: 'Requests by site and hour, the load of the server, and when it was strained',
  })
  traffic(): Promise<AgentTrafficDto> {
    return this.agentTraffic.read();
  }

  @Get('events/live')
  @ApiOperation({
    summary: 'Whether an Event is live now (status, a bout in play, today within its dates)',
  })
  eventsLive(): Promise<AgentEventsLiveDto> {
    return this.eventsLiveService.read();
  }

  @Get('logs/:service')
  @ApiOperation({
    summary: "The last lines of one container's log, scrubbed; never the database's or meta's",
  })
  log(@Param() params: AgentLogParamDto, @Query() query: AgentLogQueryDto): Promise<AgentLogDto> {
    return this.agentLogs.log(params.service, query);
  }

  @Post('containers/:service/:action')
  @HttpCode(HttpStatus.OK)
  @Throttle(AGENT_ACTION_THROTTLE)
  @ApiOperation({ summary: 'Restart or start one listed container; never stop one' })
  async containerAction(
    @Param() params: AgentContainerActionParamDto,
    @AgentActor() actor: string,
  ): Promise<AgentActionResultDto> {
    const key = componentKeyForService(params.service);
    const result = await this.systemActions.runComponentAction(key, params.action, actor);
    return maskActionResult(result, params.service, params.action);
  }

  @Post('backups')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle(AGENT_ACTION_THROTTLE)
  @ApiOperation({ summary: 'Run a backup now; a held ops lock answers 409' })
  async runBackup(@AgentActor() actor: string): Promise<AgentBackupStartedDto> {
    return maskBackupStarted(await this.backupsService.triggerBackup(actor));
  }

  @Post('tls/renew')
  @HttpCode(HttpStatus.OK)
  @Throttle(AGENT_ACTION_THROTTLE)
  @ApiOperation({ summary: 'Renew the certificates: Traefik restarts a moment after the answer' })
  async renewCertificates(@AgentActor() actor: string): Promise<AgentActionResultDto> {
    const result = await this.systemActions.renewCertificates(actor);
    return maskActionResult(result, 'traefik', 'renew-certs');
  }

  @Post('disk/prune')
  @HttpCode(HttpStatus.OK)
  @Throttle(AGENT_ACTION_THROTTLE)
  @ApiOperation({
    summary: "Free disk space: empty Docker's build cache, remove the dangling images",
  })
  async pruneDisk(@AgentActor() actor: string): Promise<AgentActionResultDto> {
    const result = await this.systemActions.pruneDisk(actor);
    return maskActionResult(result, 'docker', 'prune');
  }
}
