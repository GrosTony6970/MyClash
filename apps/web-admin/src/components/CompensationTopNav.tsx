'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { PillNav } from './PillNav';

interface Props {
  active: 'plan' | 'referees';
  /**
   * URL the tabs link under, e.g. `/org/{slug}/events/{eventId}/compensation`.
   * The "Referee compensation" tab is the base path itself; "Compensation
   * plan" is `${basePath}/plan`.
   */
  basePath: string;
}

/**
 * Pill-style sub-nav at the top of the event Compensation pages, switching
 * between the org-wide "Compensation plan" (rates + tiers) and the event's
 * "Referee compensation" report.
 */
export function CompensationTopNav({ active, basePath }: Props) {
  const { t } = useI18n();
  const tabs = [
    {
      key: 'plan' as const,
      href: `${basePath}/plan`,
      label: t('organizer.compensation.tabPlan'),
    },
    {
      key: 'referees' as const,
      href: basePath,
      label: t('organizer.compensation.tabReferees'),
    },
  ];
  return <PillNav label={t('organizer.compensation.navLabel')} active={active} tabs={tabs} />;
}
