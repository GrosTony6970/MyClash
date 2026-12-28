import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { usePoolsTab } from './usePoolsTab';

/** Which tab the Pools page opens on (UX U11). */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let tabs: ReturnType<typeof usePoolsTab>;
function Probe({ view }: { view: string }) {
  // eslint-disable-next-line react-hooks/globals -- the test reads what the hook returned
  tabs = usePoolsTab(view);
  return null;
}
const show = (view: string) => act(() => root.render(<Probe view={view} />));

beforeEach(() => {
  window.location.hash = '';
  root = createRoot(document.createElement('div'));
});
afterEach(() => act(() => root.unmount()));

describe('usePoolsTab', () => {
  it('opens a Tournament with bouts on the list, and one still to draw on Configure', () => {
    show('longsword');
    expect(tabs.activeTab).toBe('configure');
    act(() => tabs.openView(true));
    expect(tabs.activeTab).toBe('matches');
    show('rapier');
    act(() => tabs.openView(false));
    expect(tabs.activeTab).toBe('configure');
    show('longsword');
    expect(tabs.activeTab).toBe('matches');
  });

  it('stays on Configure when the Pools are drawn there', () => {
    show('longsword');
    act(() => tabs.openView(false));
    act(() => tabs.openView(true));
    expect(tabs.activeTab).toBe('configure');
  });

  it('follows the address when it names a tab, an inner tab too', async () => {
    window.location.hash = '#standings-by-pool';
    show('longsword');
    act(() => tabs.openView(true));
    expect(tabs.activeTab).toBe('standings');
    await act(async () => {
      tabs.selectTab('configure');
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(tabs.activeTab).toBe('configure');
  });
});
