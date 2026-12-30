// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { TournamentTabs } from './TournamentTabs';

/**
 * The tab an address opens. "Per pool" on the Standings writes `#standings-by-pool`: a refresh or a
 * shared link must come back to the Standings, not to the default tab.
 */
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.location.hash = '';
});

function openedTab(hash: string): string | undefined {
  window.location.hash = hash;
  act(() =>
    root.render(
      <I18nProvider locale="en">
        <TournamentTabs
          defaultTab="pools"
          tabs={[
            { key: 'pools', label: 'Pool List', panel: null, visible: true },
            { key: 'poolmatches', label: 'Pool Matches', panel: null, visible: true },
            { key: 'standings', label: 'Standings', panel: null, visible: true },
          ]}
        />
      </I18nProvider>,
    ),
  );
  return container.querySelector('[role="tab"][aria-selected="true"]')?.id;
}

describe('the tab an address opens', () => {
  it.each([
    ['#standings', 'tab-standings'],
    ['#standings-by-pool', 'tab-standings'],
    ['#poolmatches/p-1', 'tab-poolmatches'],
    ['#nothing', 'tab-pools'],
  ])('%s opens %s', (hash, tab) => {
    expect(openedTab(hash)).toBe(tab);
  });
});
