// @vitest-environment jsdom
/**
 * "Duel lost" at a halt of a running duel (slice 6 B4; rulings 1243, 1310; call 40): the team
 * side's button asks a Confirm that names the team and the duel; Confirm queues one "End round"
 * naming the team that lost, through the screen's own hook (`useDuelLost`), with no network.
 * Cancel queues nothing. Drawn in a DOM, in English.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useI18n } from '@myclash/next-i18n/client';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '@myclash/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import { useDuelLost } from '../hooks/useDuelLost';
import { I18nProvider } from '../i18n/I18nProvider';
import { db } from '../offline/db';
import { padSeries } from '../offline/pad-series';
import { ROUND_1, bout, hit } from '../offline/pad-series.fixtures';
import { DuelLostButton } from './DuelLostButton';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Duel 2 open at 3–2 on the tablet. */
const SERIES = padSeries(
  bout({ server: { ...ROUND_1, currentRound: 2 }, queued: [hit('red', 3, 2), hit('blue', 2, 2)] }),
);

function Side({ live }: { live: boolean }) {
  const { t } = useI18n();
  const duelLost = useDuelLost({
    match: TEAM_BOUT,
    matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
    syncEngine: null,
    pressed: () => undefined,
    setError: () => undefined,
    t,
  });
  return createElement(DuelLostButton, {
    teamName: 'Lyon',
    duel: SERIES.round,
    live,
    onConfirm: () => duelLost.loseAtHalt('red', SERIES),
  });
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function drawSide(live = true) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const page = createElement(I18nProvider, {
    locale: 'en',
    children: createElement(Side, { live }),
  });
  await act(async () => root!.render(page));
}

const byWords = (words: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (one) => one.textContent === words || one.getAttribute('aria-label') === words,
  ) ?? null;

async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
}

beforeEach(async () => {
  await db.outbox.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network'))),
  );
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  vi.unstubAllGlobals();
});

describe('"Duel lost" at a halt', () => {
  it('names its team; its Confirm names the team and the duel; Confirm queues one "End round"', async () => {
    await drawSide();
    const lost = byWords('Duel lost for Lyon');
    expect(lost?.textContent).toBe('Duel lost');

    await act(async () => lost!.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      'Lyon loses duel 2. The bout goes on.',
    );
    await act(async () => byWords('Confirm')!.click());
    await settle();

    const rows = await db.outbox.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'round',
      roundAction: 'end',
      round: 2,
      lost: 'red',
      endScore: { red: 3, blue: 2 },
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('Cancel queues nothing', async () => {
    await drawSide();
    await act(async () => byWords('Duel lost for Lyon')!.click());
    await act(async () => byWords('Cancel')!.click());
    await settle();

    expect(await db.outbox.count()).toBe(0);
  });

  it('the bout screen: every team side of a series of duels, live as "Wrong Fighter", nowhere else', () => {
    const view = readFileSync(join(__dirname, 'MatchView.tsx'), 'utf8');

    // A relay, a best-of and an old API (no `teamDuels`: `plan.duels` false) draw no button; an
    // individual bout has no team id. A nameless side has its team id: it gets one (call 40).
    expect(view).toMatch(
      /const duelLostOf = \(corner: PickerCorner\) =>\s+plan\.duels && \(corner === 'red' \? match\.redTeamId : match\.blueTeamId\) \? \(\s+<DuelLostButton/,
    );
    expect(view).toContain('live={fighterButtonLive(changeLive, plan, series.awaitingStart)}');
    expect(view).toContain('onConfirm={() => duelLost.loseAtHalt(corner, series)}');
    expect(view).toContain("duelLost={duelLostOf('red')}");
    expect(view).toContain("duelLost={duelLostOf('blue')}");
    // "Who fights?"'s "Duel lost: no Fighter" is queued by the same hook, after the press.
    expect(view).toContain('queueLoss: duelLost.queueLoss,');
  });

  it('is off when the side’s halt button is', async () => {
    await drawSide(false);

    expect(byWords('Duel lost for Lyon')?.disabled).toBe(true);
  });
});
