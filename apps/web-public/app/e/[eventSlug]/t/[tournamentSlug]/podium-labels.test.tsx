// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { podiumLabels } from './podium-labels';
import { SwissPodiumPanel } from './SwissPodiumPanel';

/**
 * The public podium speaks the reader's language (hard rule 6; closing review 2, older fault):
 * `MedalPodium` has no words of its own, and each public podium hands it `podiumLabels(t)`.
 */
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));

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
  vi.unstubAllGlobals();
});

describe('the public podium`s words', () => {
  it('are French on a French page: a Swiss podium with its second place still empty', async () => {
    // One ranked row: gold is named, silver is not decided.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ decided: true, entries: [{ place: 1, fighterName: 'Ada Lovelace' }] }),
      })),
    );
    await act(async () => {
      root.render(
        <I18nProvider locale="fr">
          <SwissPodiumPanel tournamentId="t-1" />
        </I18nProvider>,
      );
    });
    await act(async () => {});

    expect(container.textContent).toContain('Ada Lovelace');
    expect(container.textContent).toContain('À déterminer');
    expect(container.textContent).not.toContain('TBD');
  });

  // Alice and Zoe are exactly level: the podium crowned Alice, by her name.
  it('name nobody while the ranking waits, and both on the step they share', async () => {
    const answers = [
      { decided: false, entries: [], waitsForOrganiser: true },
      {
        decided: true,
        entries: [
          { place: 1, fighterName: 'Alice' },
          { place: 1, fighterName: 'Zoe' },
          { place: 3, fighterName: 'Ben' },
        ],
      },
    ];
    for (const [i, answer] of answers.entries()) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({ ok: true, json: async () => answer })),
      );
      await act(async () => {
        root.render(
          <I18nProvider locale="en">
            <SwissPodiumPanel key={i} tournamentId="t-1" />
          </I18nProvider>,
        );
      });
      await act(async () => {});
      if (i === 0) expect(container.textContent).toContain('once the organiser has said');
    }
    expect(container.textContent).toContain('Alice · Zoe');
    expect(container.textContent).toContain('Ben');
  });

  it('come from the dictionary, in each language', () => {
    expect(podiumLabels(createTranslator(getMessages('fr')))).toMatchObject({
      title: 'Podium',
      tbd: 'À déterminer',
    });
    expect(podiumLabels(createTranslator(getMessages('en')))).toMatchObject({
      title: 'Podium',
      fourth: '4th place',
      tbd: 'TBD',
    });
  });

  // `BracketLive` and the Tournament page read on the server or behind a live channel: their
  // wiring is pinned as text, as `bout-page.test.ts` pins the bout page's.
  it.each(['(tournament)/page.tsx', 'BracketLive.tsx', 'SwissPodiumPanel.tsx'])(
    '%s hands the podium its words',
    (file) => {
      const source = readFileSync(join(__dirname, file), 'utf8');
      const podiums = source.match(/<MedalPodium\b[\s\S]*?\/>/g) ?? [];
      expect(podiums).not.toHaveLength(0);
      for (const podium of podiums) expect(podium).toContain('labels={podiumLabels(t)}');
    },
  );
});
