import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AIUsageModule } from '../ai-usage/ai-usage.module';
import { HemaRatingsModule } from '../hema-ratings/hema-ratings.module';
import { LeaguesModule } from '../leagues/leagues.module';
import { FrozenResultsModule } from '../matches/frozen-results.module';
import { MatchesModule } from '../matches/matches.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { PrivacyModule } from '../privacy/privacy.module';
import { SupabaseService } from '../supabase/supabase.service';
import { HemaRatingsAdminController } from './hema-ratings-admin.controller';
import { AIDataQualityController } from './ai-data-quality.controller';
import { AIDataQualityService } from './ai-data-quality.service';
import { AdminAuditLogService } from './admin-audit-log.service';
import { AdminPlatformLogService } from './admin-platform-log.service';
import { BackupsAdminController } from './backups.controller';
import { BackupUploadsService } from './backup-uploads.service';
import { AdminBackupsService } from './backups.service';
import { AdminDashboardStatsService } from './admin-dashboard-stats.service';
import { AdminFeatureFlagsService } from './admin-feature-flags.service';
import { AdminOrganizationsService } from './admin-organizations.service';
import { AdminUsersService } from './admin-users.service';
import { AuditLogAdminController } from './audit-log.controller';
import { ClaimRequestsAdminController } from './claim-requests.controller';
import { ClaimRequestsService } from './claim-requests.service';
import { CustomRulesetsAdminController } from './custom-rulesets/custom-rulesets.controller';
import { CustomRulesetsService } from './custom-rulesets/custom-rulesets.service';
import { OrgCustomRulesetsController } from './custom-rulesets/org-custom-rulesets.controller';
import { AdminDashboardStatsController } from './dashboard-stats.controller';
import { ExchangeEditRequestsAdminController } from './exchange-edit-requests.controller';
import { ExchangeEditRequestsAdminService } from './exchange-edit-requests.service';
import { FeatureFlagsAdminController } from './feature-flags.controller';
import { PlatformRoleGuard } from './guards/platform-role.guard';
import { LeagueScoringSystemsController } from './league-scoring-systems/league-scoring-systems.controller';
import { LeagueScoringSystemsService } from './league-scoring-systems/league-scoring-systems.service';
import { ModelSyncService } from './model-sync.service';
import { OrganizationsAdminController } from './organizations.controller';
import { PlatformLogAdminController } from './platform-log.controller';
import { PlatformAIKeysController } from './platform-ai-keys.controller';
import { PlatformAISettingsController } from './platform-ai-settings.controller';
import { PlatformAISettingsService } from './platform-ai-settings.service';
import { PlatformAIUsageController } from './platform-ai-usage.controller';
import { PublicFeatureFlagsController } from './public-feature-flags.controller';
import { RuntimeHealthAdminController } from './runtime-health.controller';
import { AdminRuntimeHealthService } from './runtime-health.service';
import { RuntimeHealthAlertSettingsService } from './runtime-health-alert-settings.service';
import { RuntimeHealthSamplesService } from './runtime-health-samples.service';
import { createRuntimeHealthRedis } from './runtime-health/redis-connection';
import { collectDb } from './runtime-health/db-collector';
import { collectRedis } from './runtime-health/redis-collector';
import { collectQueues } from './runtime-health/queue-collector';
import { OpsAgentTraceReader } from './runtime-health/agent-trace-reader';
import { collectContainers } from './runtime-health/containers-collector';
import { collectDisk } from './runtime-health/disk-collector';
import type { S3Client } from '@aws-sdk/client-s3';
import { collectPhotoStorage } from './runtime-health/photo-storage-collector';
import {
  createPhotoBucketClient,
  headPhotoBucket,
  readPhotoBucketSetting,
  type PhotoBucketProbe,
} from '../photos/photo-bucket';
import { AdminSystemActionsService } from './system-actions.service';
import { AdminSystemVersionsService } from './system-versions.service';
import { SystemVersionsAdminController } from './system-versions.controller';
import { AdminTlsStatusService } from './tls-status.service';
import { TlsStatusAdminController } from './tls-status.controller';
import { AdminHostInfoService } from './host-info.service';
import { HostInfoAdminController } from './host-info.controller';
import { AdminCiHealthService } from './ci-health.service';
import { CiHealthAdminController } from './ci-health.controller';
import { AdminQueryErrorsService } from './query-errors.service';
import { QueryErrorsAdminController } from './query-errors.controller';
import { UsersAdminController } from './users.controller';
import { WeaponsAdminController } from './weapons/weapons-admin.controller';
import { WeaponsAdminService } from './weapons/weapons-admin.service';

@Module({
  imports: [
    HemaRatingsModule,
    MatchesModule,
    FrozenResultsModule,
    OrganizationsModule,
    AIUsageModule,
    // The club delete ranks the Leagues its Events fed again (ruling 233).
    LeaguesModule,
    // The force cleanup delete erases the person (ruling 1263).
    PrivacyModule,
  ],
  controllers: [
    OrganizationsAdminController,
    UsersAdminController,
    CustomRulesetsAdminController,
    OrgCustomRulesetsController,
    FeatureFlagsAdminController,
    PublicFeatureFlagsController,
    AuditLogAdminController,
    PlatformLogAdminController,
    ExchangeEditRequestsAdminController,
    SystemVersionsAdminController,
    TlsStatusAdminController,
    HostInfoAdminController,
    CiHealthAdminController,
    QueryErrorsAdminController,
    BackupsAdminController,
    PlatformAISettingsController,
    PlatformAIKeysController,
    PlatformAIUsageController,
    AIDataQualityController,
    AdminDashboardStatsController,
    HemaRatingsAdminController,
    LeagueScoringSystemsController,
    ClaimRequestsAdminController,
    WeaponsAdminController,
    RuntimeHealthAdminController,
  ],
  providers: [
    ClaimRequestsService,
    AdminOrganizationsService,
    AdminUsersService,
    CustomRulesetsService,
    AdminDashboardStatsService,
    AdminFeatureFlagsService,
    AdminAuditLogService,
    AdminPlatformLogService,
    ExchangeEditRequestsAdminService,
    { provide: AdminSystemVersionsService, useFactory: () => new AdminSystemVersionsService() },
    {
      provide: AdminSystemActionsService,
      // Use useFactory so Nest only injects SupabaseService; the second
      // constructor param (AdminSystemActionsServiceOptions) is an interface
      // — it has no runtime token, so leaving the service as a plain provider
      // crashes DI with "Cannot resolve parameter at index [1]".
      useFactory: (supabase: SupabaseService) => new AdminSystemActionsService(supabase),
      inject: [SupabaseService],
    },
    AdminTlsStatusService,
    AdminQueryErrorsService,
    {
      provide: AdminHostInfoService,
      // useFactory for the same reason as AdminSystemActionsService above: the
      // constructor takes the service by `import type`, so there is no runtime
      // token for Nest to resolve from metadata.
      useFactory: (systemActions: AdminSystemActionsService) =>
        new AdminHostInfoService(systemActions),
      inject: [AdminSystemActionsService],
    },
    {
      provide: AdminCiHealthService,
      // useFactory for the same reason as the two above: the constructor's
      // second and third parameters are a factory function and a clock, neither
      // of which has a runtime token for Nest to resolve.
      useFactory: (config: ConfigService) => new AdminCiHealthService(config),
      inject: [ConfigService],
    },
    {
      provide: AdminBackupsService,
      // The database client writes the audit row of a backup started by hand.
      useFactory: (supabase: SupabaseService) => new AdminBackupsService({ supabase }),
      inject: [SupabaseService],
    },
    { provide: BackupUploadsService, useFactory: () => new BackupUploadsService() },
    PlatformAISettingsService,
    ModelSyncService,
    AIDataQualityService,
    LeagueScoringSystemsService,
    WeaponsAdminService,
    PlatformRoleGuard,
    RuntimeHealthAlertSettingsService,
    RuntimeHealthSamplesService,
    {
      provide: OpsAgentTraceReader,
      // Its own lazy connection: it dials Redis only when the console reads the card.
      useFactory: (config: ConfigService) =>
        new OpsAgentTraceReader(createRuntimeHealthRedis(config)),
      inject: [ConfigService],
    },
    {
      provide: AdminRuntimeHealthService,
      useFactory: (
        settings: RuntimeHealthAlertSettingsService,
        supabase: SupabaseService,
        systemActions: AdminSystemActionsService,
        config: ConfigService,
      ) => {
        const redis = createRuntimeHealthRedis(config);
        const photoBucket = readPhotoBucketSetting((key) => config.get<string>(key));
        // The client is built on the first probe, so an unset bucket never builds one.
        let photoClient: S3Client | undefined;
        const photoProbe: PhotoBucketProbe = (bucket, signal) =>
          headPhotoBucket((photoClient ??= createPhotoBucketClient(bucket)))(bucket, signal);
        return new AdminRuntimeHealthService(settings, {
          collectDb: () => collectDb(supabase),
          collectRedis: () => collectRedis(redis),
          collectQueues: () => collectQueues(redis),
          collectDisk: () => collectDisk(systemActions),
          collectPhotoStorage: () => collectPhotoStorage(photoBucket, photoProbe),
          collectContainers: () => collectContainers(systemActions),
        });
      },
      inject: [
        RuntimeHealthAlertSettingsService,
        SupabaseService,
        AdminSystemActionsService,
        ConfigService,
      ],
    },
  ],
  exports: [
    PlatformRoleGuard,
    AdminFeatureFlagsService,
    AIDataQualityService,
    LeagueScoringSystemsService,
    AdminTlsStatusService,
    AdminRuntimeHealthService,
    RuntimeHealthAlertSettingsService,
    RuntimeHealthSamplesService,
    // Read by the ops agent's door (modules/ops-agent).
    AdminSystemVersionsService,
    AdminHostInfoService,
    AdminBackupsService,
    AdminSystemActionsService,
    // The worker's last ping, which a silent run waits for (ruling 904).
    OpsAgentTraceReader,
  ],
})
export class AdminModule {}
