import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AdminModule } from '../admin/admin.module';
import { githubSettings } from '../admin/ci-health.service';
import { GithubClient } from '../admin/ci-health/github';
import { OpsAgentTraceReader } from '../admin/runtime-health/agent-trace-reader';
import { WaitingWorkService } from '../admin/waiting-work.service';
import { AdminAgentKeysController } from './admin-agent-keys.controller';
import { AgentActivityService } from './agent-activity.service';
import { AgentCiService } from './agent-ci.service';
import { AgentEventsLiveService } from './agent-events-live.service';
import { AgentKeyGuard } from './agent-key.guard';
import { AgentKeysService } from './agent-keys.service';
import { AgentLogsService } from './agent-logs.service';
import { AgentServerService } from './agent-server.service';
import { AgentTrafficService } from './agent-traffic.service';
import { AgentWaitingService } from './agent-waiting.service';
import { OpsAgentController } from './ops-agent.controller';

/**
 * The ops agent's door and its key (the ops agent's design). It reads through the admin services
 * and owns nothing the admin module depends on, so it imports `AdminModule` with no cycle.
 */
@Module({
  imports: [AdminModule],
  controllers: [OpsAgentController, AdminAgentKeysController],
  providers: [
    AgentKeyGuard,
    AgentKeysService,
    AgentEventsLiveService,
    AgentActivityService,
    // Its own instance of the console's service: it holds no state.
    WaitingWorkService,
    AgentWaitingService,
    {
      provide: AgentCiService,
      useFactory: (config: ConfigService) => {
        const { repo, token, branch } = githubSettings(config);
        return new AgentCiService(new GithubClient(repo, token), branch);
      },
      inject: [ConfigService],
    },
    // useFactory: the constructor's options parameter is an interface, which Nest cannot inject
    // (admin.module.ts, AdminSystemActionsService).
    { provide: AgentLogsService, useFactory: () => new AgentLogsService() },
    {
      provide: AgentServerService,
      useFactory: (traces: OpsAgentTraceReader) => new AgentServerService(traces),
      inject: [OpsAgentTraceReader],
    },
    {
      provide: AgentTrafficService,
      useFactory: (traces: OpsAgentTraceReader) => new AgentTrafficService(traces),
      inject: [OpsAgentTraceReader],
    },
  ],
})
export class OpsAgentModule {}
