'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { PillNav } from '../PillNav';

interface Props {
  active: 'scoring' | 'penalty' | 'league';
  /**
   * URL prefix the three tabs link under. Defaults to `/admin/rulesets`
   * for the super-admin pages; organizer pages pass `/org/{slug}/rulesets`.
   */
  basePath?: string;
}

/**
 * Pill-style sub-nav rendered at the top of the Scoring + Penalty + League
 * ruleset pages so the operator can switch between tabs without going back
 * through the side menu. Used by both the super-admin (/admin/rulesets/*)
 * and organizer (/org/[slug]/rulesets/*) surfaces via the `basePath` prop.
 */
export function RulesetsTopNav({ active, basePath = '/admin/rulesets' }: Props) {
  const { t } = useI18n();
  const tabs = [
    {
      key: 'scoring' as const,
      href: `${basePath}/scoring`,
      label: t('admin.rulesets.tabScoring'),
    },
    {
      key: 'penalty' as const,
      href: `${basePath}/penalty`,
      label: t('admin.rulesets.tabPenalty'),
    },
    {
      key: 'league' as const,
      href: `${basePath}/league`,
      label: t('admin.rulesets.tabLeague'),
    },
  ];
  return <PillNav label={t('admin.rulesets.navLabel')} active={active} tabs={tabs} />;
}
