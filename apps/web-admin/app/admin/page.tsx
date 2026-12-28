'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminPageHeader, FoilMark, MetricCard, StatsGrid } from '@myclash/ui';
import { localeToBcp47 } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';

/** Null: the server could not read this number. The card shows a dash. */
type Total = number | null;

type DashboardStats = {
  generatedAt: string;
  organizations: { total: Total; active: Total; suspended: Total };
  events: { total: Total; draft: Total; publishedOrRunning: Total; completed: Total };
  tournaments: { total: Total; draft: Total; active: Total; completed: Total };
  people: {
    globalPersons: Total;
    fighters: Total;
    eventPersons: Total;
    claimedProfiles: Total;
  };
  activity: {
    registrations: Total;
    matches: Total;
    completedMatches: Total;
    exchanges: Total;
  };
  recent: {
    days: number;
    newOrganizations: Total;
    newEvents: Total;
    newTournaments: Total;
    newGlobalPersons: Total;
    completedMatches: Total;
  };
  clubs: { total: Total };
  leagues: { total: Total };
  platformUsers: { total: Total };
};

export default function SuperAdminDashboardPage() {
  const { t, locale } = useI18n();
  const apiUrl = getPublicApiUrl();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);
  // AI summary is not part of dashboard-stats, so it fetches separately. It
  // stays null (section hidden) until at least one call succeeds — we never
  // show zeros on a failed load.
  const [aiSummary, setAiSummary] = useState<{ spent: number; ceiling: number | null } | null>(
    null,
  );

  useEffect(() => {
    const controller = new AbortController();

    void apiRequest<DashboardStats>(apiUrl, '/api/v1/admin/dashboard-stats', {
      signal: controller.signal,
    })
      .then((r) => {
        if (r.ok) {
          setStats(r.data);
          setStatsError(null);
          return;
        }
        // Losing the session and lacking the platform role read the same to a
        // guard; on this screen they read the same to the operator too, and the
        // server's own words for it name no tier. Same ruling as admin/backups.
        if (r.kind === 'unauthenticated') {
          setStatsError(t('admin.dashboard.statsAccessDenied'));
          return;
        }
        const message = failureMessage(r, t, t('admin.dashboard.statsLoadError'));
        if (message) setStatsError(message);
      })
      .finally(() => setLoadingStats(false));

    return () => controller.abort();
  }, [apiUrl, t]);

  useEffect(() => {
    const controller = new AbortController();
    // The month's spend against the ceiling is the platform budget's own number: the
    // organisations' keys + the platform key (ruling 1167), as the budget check counts it.
    void apiRequest<{ monthlyBudgetEur: number | null; spentMtdEur: number }>(
      apiUrl,
      '/api/v1/admin/ai-settings',
      { signal: controller.signal },
    ).then((cfg) => {
      // A summary card, not a screen: if the read did not land the section stays
      // hidden, exactly as before. The dashboard's own error line belongs to
      // the stats read above.
      if (!cfg.ok) return;
      setAiSummary({ spent: cfg.data.spentMtdEur, ceiling: cfg.data.monthlyBudgetEur });
    });
    return () => controller.abort();
  }, [apiUrl]);

  const formatNumber = useCallback(
    (value: Total) =>
      value === null ? '—' : new Intl.NumberFormat(localeToBcp47(locale)).format(value),
    [locale],
  );

  const metricSections = useMemo(() => {
    if (!stats) return [];
    return [
      {
        headingKey: 'admin.dashboard.section.platform',
        cards: [
          {
            label: t('admin.dashboard.stats.organizations'),
            value: stats.organizations.total,
            detail: t('admin.dashboard.stats.organizationsDetail', {
              active: formatNumber(stats.organizations.active),
              suspended: formatNumber(stats.organizations.suspended),
            }),
          },
          {
            label: t('admin.dashboard.stats.clubs'),
            value: stats.clubs.total,
            detail: t('admin.dashboard.stats.clubsDetail'),
          },
          {
            label: t('admin.dashboard.stats.leagues'),
            value: stats.leagues.total,
            detail: t('admin.dashboard.stats.leaguesDetail'),
          },
          {
            label: t('admin.dashboard.stats.platformUsers'),
            value: stats.platformUsers.total,
            detail: t('admin.dashboard.stats.platformUsersDetail'),
          },
        ],
      },
      {
        headingKey: 'admin.dashboard.section.content',
        cards: [
          {
            label: t('admin.dashboard.stats.eventsLive'),
            value: stats.events.publishedOrRunning,
            detail: t('admin.dashboard.stats.eventsLiveDetail', {
              total: formatNumber(stats.events.total),
            }),
          },
          {
            label: t('admin.dashboard.stats.eventsCompleted'),
            value: stats.events.completed,
            detail: t('admin.dashboard.stats.eventsCompletedDetail', {
              draft: formatNumber(stats.events.draft),
            }),
          },
          {
            label: t('admin.dashboard.stats.tournamentsCreated'),
            value: stats.tournaments.total,
            detail: t('admin.dashboard.stats.tournamentsCreatedDetail', {
              active: formatNumber(stats.tournaments.active),
            }),
          },
          {
            label: t('admin.dashboard.stats.tournamentsCompleted'),
            value: stats.tournaments.completed,
            detail: t('admin.dashboard.stats.tournamentsCompletedDetail', {
              draft: formatNumber(stats.tournaments.draft),
            }),
          },
          {
            label: t('admin.dashboard.stats.fighters'),
            value: stats.people.fighters,
            detail: t('admin.dashboard.stats.fightersDetail', {
              global: formatNumber(stats.people.globalPersons),
            }),
          },
        ],
      },
      {
        headingKey: 'admin.dashboard.section.activity',
        cards: [
          {
            label: t('admin.dashboard.stats.registrations'),
            value: stats.activity.registrations,
            detail: t('admin.dashboard.stats.registrationsDetail', {
              persons: formatNumber(stats.people.eventPersons),
            }),
          },
          {
            label: t('admin.dashboard.stats.completedMatches'),
            value: stats.activity.completedMatches,
            detail: t('admin.dashboard.stats.completedMatchesDetail', {
              total: formatNumber(stats.activity.matches),
            }),
          },
          {
            label: t('admin.dashboard.stats.exchanges'),
            value: stats.activity.exchanges,
            detail: t('admin.dashboard.stats.exchangesDetail', {
              claimed: formatNumber(stats.people.claimedProfiles),
            }),
          },
        ],
      },
    ];
  }, [stats, t, formatNumber]);

  return (
    <main className="mx-auto max-w-[110rem] px-6 py-12 lg:px-8">
      <AdminPageHeader
        eyebrow={t('admin.dashboard.eyebrow')}
        title={t('admin.dashboard.title')}
        subtitle={t('admin.dashboard.description')}
        actions={
          stats ? (
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              {t('admin.dashboard.statsUpdated', {
                date: new Date(stats.generatedAt).toLocaleString(localeToBcp47(locale)),
              })}
            </p>
          ) : null
        }
      />

      <section className="mb-12">
        {loadingStats ? (
          <p className="rounded-md border border-border bg-surface px-4 py-3 text-sm text-muted">
            {t('admin.dashboard.statsLoading')}
          </p>
        ) : statsError ? (
          <p className="rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {statsError}
          </p>
        ) : stats ? (
          <>
            {metricSections.map((section, sectionIdx) => (
              <div key={section.headingKey} className={sectionIdx === 0 ? '' : 'mt-10'}>
                <div className="mb-4 flex items-center gap-3">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-accent">
                    {t(section.headingKey)}
                  </h2>
                  <FoilMark className="text-muted" width={32} />
                </div>
                <StatsGrid cols={3}>
                  {section.cards.map((card, cardIdx) => (
                    <MetricCard
                      key={card.label}
                      label={card.label}
                      value={formatNumber(card.value)}
                      detail={card.detail}
                      className="metric-card"
                      style={{ animationDelay: `${(sectionIdx * 4 + cardIdx) * 60}ms` }}
                    />
                  ))}
                </StatsGrid>
              </div>
            ))}
            <div className="mt-10 rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning">
              {t('admin.dashboard.statsRecent', {
                days: stats.recent.days,
                organizations: formatNumber(stats.recent.newOrganizations),
                events: formatNumber(stats.recent.newEvents),
                tournaments: formatNumber(stats.recent.newTournaments),
                persons: formatNumber(stats.recent.newGlobalPersons),
                matches: formatNumber(stats.recent.completedMatches),
              })}
            </div>
          </>
        ) : null}
      </section>

      {aiSummary && (
        <section className="mb-12">
          <div className="mb-4 flex items-center gap-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-accent">
              {t('admin.dashboard.section.ai')}
            </h2>
            <FoilMark className="text-muted" width={32} />
          </div>
          <StatsGrid cols={3}>
            <MetricCard
              label={t('admin.dashboard.stats.aiSpend')}
              value={`€${aiSummary.spent.toFixed(2)}`}
            />
            <MetricCard
              label={t('admin.dashboard.stats.aiBudgetCeiling')}
              value={
                aiSummary.ceiling == null
                  ? t('admin.aiSettings.keys.unlimited')
                  : `€${aiSummary.ceiling.toFixed(2)}`
              }
            />
            <MetricCard
              label={t('admin.dashboard.stats.aiUtilization')}
              value={
                aiSummary.ceiling && aiSummary.ceiling > 0
                  ? `${Math.round((aiSummary.spent / aiSummary.ceiling) * 100)}%`
                  : '—'
              }
            />
          </StatsGrid>
          <div className="mt-4">
            <Link href="/admin/ai" className="text-sm font-semibold text-accent hover:underline">
              {t('admin.dashboard.manageAi')}
            </Link>
          </div>
        </section>
      )}
    </main>
  );
}
