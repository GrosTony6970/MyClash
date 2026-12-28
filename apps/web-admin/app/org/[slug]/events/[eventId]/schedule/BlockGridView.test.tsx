import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildScheduleBlocks, type BlockMatchInput } from '@myclash/schedule-core';
import { I18nProvider } from '@/i18n/I18nProvider';
import { BlockGridView } from './BlockGridView';

/**
 * The semi-finals are on pistes 1 and 3, and piste 2 is free. They were drawn as one block from
 * piste 1 to piste 3, so piste 2 looked taken.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const semi = (n: number, liceId: string): BlockMatchInput => ({
  ...{ id: `sf-${n}`, liceId, scheduledAt: '2026-12-19T10:00:00Z', durationMinutes: 30 },
  ...{ poolId: null, poolName: null, phaseType: 'single_elim', tournamentName: 'Longsword Open' },
  ...{ roundCode: `LSW-B-SF-M${n}`, redFighterName: null, blueFighterName: null },
});
const onEditBlock = vi.fn();
const onBlockDragStart = vi.fn();

function draw(...liceIds: string[]) {
  const blocks = buildScheduleBlocks(
    liceIds.map((id, i) => semi(i + 1, id)),
    () => 'Semi-finals',
  );
  const nothing = () => undefined;
  const props: ComponentProps<typeof BlockGridView> = {
    lices: ['l1', 'l2', 'l3', 'l4'].map((id) => ({ id, name: id })),
    ...{ blocks, breaks: [], tournamentColorByName: new Map(), drift: new Map() },
    ...{ baseDate: '2026-12-19', timezone: 'UTC', gridStartHour: 8, gridEndSlot: 120 },
    ...{ nowSlot: null, conflictMatchIds: new Set<string>(), pinnedIds: new Set<string>() },
    ...{ readOnly: false, overlapBlockKeys: new Set<string>(), slotHeightPx: 16 },
    ...{ focusedTournament: null, dragOverLiceId: null, onEditBlock, onBlockDragStart },
    ...{ onFree: nothing, onShiftLice: nothing, onEditBreak: nothing, onDeleteBlock: nothing },
    ...{ onDeleteBreak: nothing, onResizeBlockTime: nothing, onResizeBreakTime: nothing },
    ...{ onResizeBlockStart: nothing, onResizeBreakStart: nothing, onResizeBlockLices: nothing },
    ...{ onBlockDragEnd: nothing, onBreakDragStart: nothing, onBreakDragEnd: nothing },
    ...{ onDropOnLice: nothing, onEditLice: nothing, onCreateAtCell: nothing },
    onDragOverLice: nothing,
  };
  act(() =>
    root.render(
      <I18nProvider locale="en">
        <BlockGridView {...props} />
      </I18nProvider>,
    ),
  );
  return { block: blocks[0]!, pieces: [...container.querySelectorAll<HTMLElement>('[draggable]')] };
}
const columnsOf = (pieces: HTMLElement[]) => pieces.map((piece) => piece.style.gridColumn).sort();

describe('a round on pistes that are not side by side', () => {
  it('leaves the piste between them free', () => {
    // Column 1 is the time ruler: piste 1 is column 2.
    expect(columnsOf(draw('l1', 'l3').pieces)).toEqual(['2 / 3', '4 / 5']);
    expect(columnsOf(draw('l1', 'l2', 'l4').pieces)).toEqual(['2 / 4', '5 / 6']);
  });

  it('is one block when they are', () => {
    expect(columnsOf(draw('l1', 'l2', 'l3').pieces)).toEqual(['2 / 5']);
  });

  it('opens and drags as the whole round from each piece', () => {
    const { block, pieces } = draw('l1', 'l3');
    for (const piece of pieces) {
      const name = [...piece.querySelectorAll<HTMLElement>('*')].filter(
        (el) => el.textContent === 'Semi-finals',
      );
      act(() => name.at(-1)!.click());
      act(() => void piece.dispatchEvent(new Event('dragstart', { bubbles: true })));
    }
    expect(onEditBlock.mock.calls).toEqual([[block], [block]]);
    expect(onBlockDragStart.mock.calls).toEqual([[block], [block]]);
  });

  it('has one edge that changes its pistes, on its last piece', () => {
    const { pieces } = draw('l1', 'l3');
    const edges = pieces.map((piece) => piece.querySelectorAll('.cursor-col-resize').length);
    const last = pieces.findIndex((piece) => piece.style.gridColumn === '4 / 5');
    expect(edges).toEqual(pieces.map((_, i) => (i === last ? 1 : 0)));
  });
});
