import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AdminModule } from '../admin/admin.module';
import { githubSettings } from '../admin/ci-health.service';
import { GithubClient } from '../admin/ci-health/github';
import { AdminAgentKeysController } from './admin-agent-keys.controller';
import { AgentActivityService } from './agent-activity.service';
import { AgentCiService } from './agent-ci.service';
import { AgentEventsLiveService } from './agent-events-live.service';
import { AgentKeyGuard } from './agent-key.guard';
import { AgentKeysService } from './agent-keys.service';
import { AgentLogsService } from './agent-logs.service';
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
  ],
})
export class OpsAgentModule {}
