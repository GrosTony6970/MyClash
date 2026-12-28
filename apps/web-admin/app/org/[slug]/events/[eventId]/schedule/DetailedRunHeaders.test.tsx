import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DetailedRunHeaders } from './DetailedRunHeaders';
import type { HeaderRunGroup } from './schedule-types';

/**
 * The strip of a run in the Detailed view. A click on its name asked to clear the run; in the Blocks
 * view the same run had a pencil. Its name now opens the run's window in both (ruling 1879).
 */
const RUN = {
  key: 'pool-3',
  label: 'Pool 3',
  tournamentName: 'Longsword',
  tournamentColor: null,
  liceIndex: 0,
  startSlot: 0,
  endSlot: 12,
  matchCount: 6,
  matchIds: ['m1', 'm2'],
  rests: [],
} as unknown as HeaderRunGroup;

let root: Root;
let host: HTMLDivElement;
const onEditRun = vi.fn();
const onClearRun = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  onEditRun.mockReset();
  onClearRun.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const draw = (edit: typeof onEditRun | null) =>
  act(() =>
    root.render(
      <I18nProvider locale="en">
        <DetailedRunHeaders
          groups={[RUN]}
          rowFor={(slot) => slot + 3}
          onEditRun={edit}
          onClearRun={onClearRun}
          onDragStart={vi.fn()}
          onDragEnd={vi.fn()}
        />
      </I18nProvider>,
    ),
  );

it('opens the run on its name, and clears it on ✕ alone', () => {
  draw(onEditRun);
  act(() => host.querySelector<HTMLElement>('[role="button"]')!.click());
  expect(onEditRun).toHaveBeenCalledWith(RUN);
  expect(onClearRun).not.toHaveBeenCalled();

  act(() => host.querySelector('button')!.click());
  expect(onClearRun).toHaveBeenCalledWith(RUN);
  expect(onEditRun).toHaveBeenCalledTimes(1);
});

it('offers neither on an archived Event', () => {
  draw(null);
  expect(host.textContent).toContain('Pool 3 - Longsword');
  expect(host.querySelector('button, [role="button"]')).toBeNull();
});
