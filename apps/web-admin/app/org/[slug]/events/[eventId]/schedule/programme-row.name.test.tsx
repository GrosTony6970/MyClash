import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProgrammeBlock } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { BlockRow } from './programme';

/**
 * S4, ruling 85: Marie empties the name of a bar in the planner. Her lunch bar, made by Suggest,
 * goes back to its display name ("Lunch break", "Pause déjeuner"). Her own "Photos" bar has no
 * kind: no display name exists for it, so it keeps an empty name and Save refuses it, as before.
 * Sent as no name, the database refused it with a server error.
 */
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const BAR: ProgrammeBlock = {
  id: 'bar-1',
  eventId: 'e1',
  dayIndex: 0,
  sortOrder: 0,
  blockType: 'break',
  label: 'Repas',
  competitionId: null,
  competitionName: null,
  nameKind: 'lunch',
  competitionPhase: null,
  competitionRound: 1,
  competitionRounds: 1,
  workshopId: null,
  liceCount: 0,
  startTime: '12:00',
  endTime: '13:00',
  colorHex: null,
  generatedAt: null,
  estimated: false,
};
const none = () => undefined;

/** The row drawn and opened, its name emptied: what the row asks to change. */
async function emptyTheName(block: ProgrammeBlock) {
  const onChange = vi.fn();
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <BlockRow
          block={block}
          dragging={false}
          onDragStart={none}
          onDragOver={none}
          onDragEnd={none}
          onChange={onChange}
          onRemove={none}
          onApplyWarning={none}
          onDismissWarning={none}
        />
      </I18nProvider>,
    );
  });
  const open = [...container.querySelectorAll('button')].find((b) => b.textContent === '▾');
  await act(async () => open!.click());
  const input = [...container.querySelectorAll('label')]
    .find((l) => l.textContent?.startsWith('Label'))!
    .querySelector('input')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return onChange.mock.calls.at(-1)?.[0];
}

describe('a name emptied in the planner', () => {
  it('a bar with a kind goes back to its display name', async () => {
    expect(await emptyTheName(BAR)).toEqual({ label: null });
  });

  it('a bar of the organiser with no kind keeps an empty name', async () => {
    const photos = { ...BAR, blockType: 'admin' as const, label: 'Photos', nameKind: null };
    expect(await emptyTheName(photos)).toEqual({ label: '' });
  });
});
