// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { FinalRankingTab } from './FinalRankingTab';

/**
 * The public final ranking reads the API's places (`GET final-ranking`, Task 4). The story: the
 * Lyon Open's Longsword has no bracket; its last pool round is over, Ada first, Grace second
 * (decision 41). Before, the tab drew the bracket only, and said nothing at all here.
 */
const pool = (entrantId: string, fighterName: string, place: number) => ({
  place,
  entrantId,
  kind: 'individual',
  fighterName,
  clubAbbrev: null,
  colour: null,
  poolScore: 3 - place,
  resultKind: 'pool',
});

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
  vi.unstubAllGlobals();
});

async function draw(body: unknown) {
  const fetched = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(body) }));
  vi.stubGlobal('fetch', fetched);
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <FinalRankingTab tournamentId="t-1" bracketSlots={[]} />
      </I18nProvider>,
    );
  });
  await act(async () => {});
  return fetched;
}

describe('the public final ranking', () => {
  it('shows the places of a Tournament with no bracket, once its last pool round is over', async () => {
    const fetched = await draw({
      decided: true,
      source: 'pools',
      entries: [pool('r1', 'Ada', 1), pool('r2', 'Grace', 2)],
      livePhaseId: 'pool-phase-2',
    });

    const rows = [...container.querySelectorAll('tbody tr')].map((tr) => tr.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Ada');
    expect(rows[1]).toContain('Grace');
    expect(String((fetched.mock.calls[0] as unknown[] | undefined)?.[0])).toMatch(
      /\/api\/v1\/tournaments\/t-1\/final-ranking$/,
    );
  });

  // Two are exactly level: every match is complete, so "once every match is complete" is untrue.
  it('says that it waits for the organiser when entrants are exactly level', async () => {
    const waits = { decided: false, source: null, entries: [], waitsForOrganiser: true };
    await draw({ ...waits, livePhaseId: null });
    expect(container.querySelector('tbody')).toBeNull();
    expect(container.textContent).toContain('once the organiser has said who comes first');
  });

  it('says the ranking is not ready while the Tournament is not decided', async () => {
    await draw({ decided: false, source: null, entries: [], livePhaseId: null });
    expect(container.querySelector('tbody')).toBeNull();
    expect(container.textContent).not.toBe('');
  });
});
