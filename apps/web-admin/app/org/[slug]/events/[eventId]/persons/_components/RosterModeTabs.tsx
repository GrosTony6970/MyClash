'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { SegmentedTabs } from '@myclash/ui';

/** The lists of the Participants page: the roster, the queues, the texts of the big screen. */
export type RosterMode = 'persons' | 'waiting-list' | 'presentation-texts';

/** The roster is the page's own address; each other list has its hash. */
const hashOf = (mode: RosterMode) => (mode === 'persons' ? '' : `#${mode}`);

function modeOfAddress(): RosterMode {
  if (typeof window === 'undefined') return 'persons';
  const { hash } = window.location;
  if (hash === '#waiting-list') return 'waiting-list';
  return hash === '#presentation-texts' ? 'presentation-texts' : 'persons';
}

/**
 * The list shown, kept in the address. `textsOffered` false: an address that names the texts opens the
 * roster, for good, so a Fighter added later does not take the organiser off it.
 */
export function useRosterMode(textsOffered: boolean | null) {
  const [mode, setMode] = useState<RosterMode>(modeOfAddress);
  if (mode === 'presentation-texts' && textsOffered === false) setMode('persons');
  useEffect(() => {
    if (window.location.hash !== hashOf(mode)) {
      // The query holds the Tournament tab: keep it.
      const { pathname, search } = window.location;
      window.history.replaceState(null, '', `${pathname}${search}${hashOf(mode)}`);
    }
  }, [mode]);
  return [mode, setMode] as const;
}

export function RosterModeTabs({
  mode,
  onChange,
  textsOffered,
}: {
  mode: RosterMode;
  onChange: (mode: RosterMode) => void;
  textsOffered: boolean | null;
}) {
  const { t } = useI18n();
  return (
    <SegmentedTabs<RosterMode>
      aria-label={t('admin.orgPersons.modes')}
      className="mb-4 w-fit max-w-full"
      value={mode}
      onChange={onChange}
      tabs={[
        { value: 'persons', label: t('admin.orgPersons.modePersons') },
        { value: 'waiting-list', label: t('admin.orgPersons.modeWaitingList') },
        ...(textsOffered
          ? [
              {
                value: 'presentation-texts' as const,
                label: t('admin.orgPersons.bigScreen.mode'),
              },
            ]
          : []),
      ]}
    />
  );
}
