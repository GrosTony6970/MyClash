import { useEffect, useState } from 'react';
import { parseHashTab } from './parse-hash-tab';

export type TabKey = 'configure' | 'matches' | 'standings' | 'referees';

export const TABS: Array<{ key: TabKey; labelKey: string }> = [
  { key: 'configure', labelKey: 'organizer.pools.tabs.configure' },
  { key: 'matches', labelKey: 'organizer.pools.tabs.matches' },
  { key: 'standings', labelKey: 'organizer.pools.tabs.standings' },
  { key: 'referees', labelKey: 'organizer.pools.tabs.referees' },
];

/** The tab the address names, or null. An inner tab layers its own state into the hash
 *  (`#standings-by-pool`): the leading segment names the tab. */
function readHashTab(): TabKey | null {
  if (typeof window === 'undefined') return null;
  return parseHashTab(
    window.location.hash,
    TABS.map((t) => t.key),
  );
}

/**
 * The tab of the Pools page. The address decides; with none named, a view (a Tournament's pool round)
 * whose bouts are drawn opens on their list, and one still to draw on Configure (UX U11: every visit
 * landed on the screen with Redraw and Delete).
 *
 * The first read of a view decides, once: Pools drawn while she is on Configure do not take her away.
 */
export function usePoolsTab(viewKey: string) {
  const [named, setNamed] = useState<TabKey | null>(null);
  const [opened, setOpened] = useState<Readonly<Record<string, TabKey>>>({});

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs the active tab from the URL hash on mount and on hashchange
    setNamed(readHashTab());
    const onHash = () => setNamed(readHashTab());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return {
    activeTab: named ?? opened[viewKey] ?? 'configure',
    /** What the first read of the view found: has it bouts? */
    openView: (hasBouts: boolean) =>
      setOpened((views) =>
        viewKey in views ? views : { ...views, [viewKey]: hasBouts ? 'matches' : 'configure' },
      ),
    selectTab: (key: TabKey) => {
      // The hashchange listener above drives the tab.
      window.location.hash = `#${key}`;
    },
  };
}
