import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BlockDiagnostic } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { GenerateBlockLines, isBlockFine } from './GenerateBlockLines';

/**
 * Sunday morning: Saturday's Pools are all fought, so Generate leaves them where they are (ADR-020)
 * and lays none. The line says so. It is not the "×" of a bar the organiser has to fix.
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

const bar = (over: Partial<BlockDiagnostic>): BlockDiagnostic => ({
  blockId: 'bar-1',
  bar: {
    blockType: 'competition',
    label: null,
    nameKind: null,
    competitionName: 'Longsword',
    competitionPhase: 'pool',
    competitionRound: 1,
    competitionRounds: 1,
  },
  fetchedMatches: 12,
  scheduledMatches: 0,
  startedMatches: 0,
  pinnedMatches: 0,
  licesAvailable: 4,
  ...over,
});

function lineOf(diagnostic: BlockDiagnostic, locale: 'en' | 'fr' = 'en'): string {
  act(() =>
    root.render(
      <I18nProvider locale={locale}>
        <GenerateBlockLines diagnostics={[diagnostic]} className="" />
      </I18nProvider>,
    ),
  );
  return container.querySelector('li')!.textContent!;
}

describe('GenerateBlockLines', () => {
  it('marks a bar whose bouts have all started as fine, and says they stay', () => {
    const fought = bar({ startedMatches: 12 });
    expect(isBlockFine(fought)).toBe(true);
    expect(lineOf(fought)).toMatch(/^✓ .*started or finished, left in place: 12$/);
    expect(lineOf(fought, 'fr')).toMatch(/commencés ou terminés, laissés en place : 12$/);
  });

  it('and one whose bouts are fought or placed by hand', () => {
    const held = bar({ startedMatches: 5, pinnedMatches: 7 });
    expect(isBlockFine(held)).toBe(true);
    expect(lineOf(held)).toMatch(/left in place: 5 · placed by hand, left in place: 7$/);
    expect(lineOf(held, 'fr')).toMatch(/placés à la main, laissés en place : 7$/);
  });

  it('names the bar in the language of the reader', () => {
    expect(lineOf(bar({}))).toContain('Longsword — Pools');
    expect(lineOf(bar({}), 'fr')).toContain('Longsword — Poules');
  });

  it('says nothing of started bouts when there are none', () => {
    expect(lineOf(bar({ scheduledMatches: 12 }))).not.toContain('left in place');
  });

  // The server counts no voided bout, so a bar whose bouts are all voided reads like one not drawn yet.
  it('names both reasons a bar has no bout to place', () => {
    const none = bar({ fetchedMatches: 0 });
    expect(lineOf(none)).toMatch(
      / · no bouts to place: the draw has not run, or every bout is voided$/,
    );
    expect(lineOf(none, 'fr')).toMatch(
      / · aucun combat à placer : le tirage n’est pas fait, ou tous sont annulés$/,
    );
  });

  it.each([
    [{ fetchedMatches: 0 }, '∅'],
    [{ licesAvailable: 0 }, '⚠'],
    // One bout fought, and the eleven others with no piste to go on.
    [{ licesAvailable: 0, startedMatches: 1 }, '⚠'],
    [{}, '×'],
  ])('keeps the mark of a bar to fix (%o)', (over, mark) => {
    expect(isBlockFine(bar(over))).toBe(false);
    expect(lineOf(bar(over)).startsWith(mark)).toBe(true);
  });
});
