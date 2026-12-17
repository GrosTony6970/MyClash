import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProgrammeBlock } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { BlockRow } from './programme';

/**
 * S4, ruling 75: Marie's programme before the draw. The Longsword's round 2 block is an estimate:
 * its row says "Estimated" ("Estimé" in French). Round 1 is drawn, and its row says nothing.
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

const BLOCK: ProgrammeBlock = {
  id: 'bar-2',
  eventId: 'e1',
  dayIndex: 0,
  sortOrder: 1,
  blockType: 'competition',
  label: 'Longsword — Pools, round 2',
  competitionId: 't-1',
  competitionName: 'Longsword',
  nameKind: null,
  competitionPhase: 'pool',
  competitionRound: 2,
  competitionRounds: 2,
  workshopId: null,
  liceCount: 2,
  startTime: '13:30',
  endTime: '16:00',
  colorHex: null,
  generatedAt: null,
  estimated: true,
};
const none = () => undefined;

async function draw(block: ProgrammeBlock, locale: 'en' | 'fr' = 'en') {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <BlockRow
          block={block}
          dragging={false}
          onDragStart={none}
          onDragOver={none}
          onDragEnd={none}
          onChange={none}
          onRemove={none}
          onApplyWarning={none}
          onDismissWarning={none}
        />
      </I18nProvider>,
    );
  });
  return container.textContent ?? '';
}

describe("the programme's row of a block not drawn yet", () => {
  it('says it is estimated, in English and in French', async () => {
    expect(await draw(BLOCK)).toContain('Estimated');
    expect(await draw(BLOCK, 'fr')).toContain('Estimé');
  });

  it('says nothing of a drawn part', async () => {
    expect(await draw({ ...BLOCK, estimated: false })).not.toContain('Estimated');
  });
});
