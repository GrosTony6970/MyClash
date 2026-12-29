import type * as React from 'react';

/**
 * The keys of a row of tabs, for the `onKeyDown` of each `role="tab"`: Left, Right, Home and End
 * open the tab they reach and give it the focus. Every tab stays a stop of the Tab key too.
 */
export function tabArrows(event: React.KeyboardEvent<HTMLElement>): void {
  const row = event.currentTarget.closest('[role="tablist"]');
  if (!row) return;
  const tabs = [...row.querySelectorAll<HTMLElement>('[role="tab"]')];
  const at = tabs.indexOf(event.currentTarget);
  const reached: Record<string, number> = {
    ArrowRight: (at + 1) % tabs.length,
    ArrowLeft: (at - 1 + tabs.length) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  };
  const tab = tabs[reached[event.key] ?? -1];
  if (!tab) return;
  event.preventDefault();
  tab.focus();
  tab.click();
}
