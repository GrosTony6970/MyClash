// @vitest-environment jsdom
/**
 * The refused-rows inbox says "duel" for a row of a series of duels (closing review 6b, 1b M4), as
 * the clock line of the same bout does: a Start refused because the duel before it is over reads
 * "This duel is over. Start the next duel first." The inbox lists rows of many bouts, so each
 * bout's plan is read from the copy the tablet keeps. A relay best-of, and a bout with no copy
 * kept, keep the round's words. Drawn in a DOM, in English, with no network.
 */
import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { MatchFormatConfig } from '@myclash/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RejectedEntry } from '../offline/db';
import { db } from '../offline/db';
import { keepBout } from '../offline/kept-bout';
import { DUELS } from '../offline/pad-series.duels.fixtures';
import { FORMAT } from '../offline/pad-series.fixtures';
import type { SyncEngine } from '../offline/sync';
import { I18nProvider } from '../i18n/I18nProvider';
import type { MatchInfo } from './MatchView';
import { QuarantineInbox } from './QuarantineInbox';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A team bout of a Pool as the tablet keeps it, on its own copy of the format. */
const keptBoutOf = (id: string, matchFormat: MatchFormatConfig) =>
  ({
    id,
    matchNumberLabel: 'L1-P1-M2',
    status: 'running',
    redScore: 0,
    blueScore: 0,
    redFighterName: 'Lyon',
    blueFighterName: 'Paris',
    phaseType: 'pool',
    bestOf: 3,
    rules: { matchFormat, afterblowMode: 'full', buttons: {}, cardRulesetId: null },
  }) as unknown as MatchInfo;

/** A Start of `matchId` the server refused: the round (or duel) before it is over. */
const heldStart = (matchId: string, at: number): RejectedEntry => ({
  kind: 'press',
  pressAction: 'start',
  clientUuid: `start-${matchId}`,
  matchId,
  sequence: at,
  occurredAt: '2026-12-08T10:00:00.000Z',
  createdAt: at,
  attempts: 1,
  rejectedReason: 'The API’s own English',
  rejectedCode: 'round_awaits_advance',
  rejectedAt: at,
});

const SYNC = { refreshState: () => Promise.resolve() } as unknown as SyncEngine;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

const rows = () => [...document.querySelectorAll('[data-testid="quarantine-row"]')];

async function drawInbox(): Promise<string[]> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const inbox = createElement(QuarantineInbox, { open: true, onClose: () => {}, syncEngine: SYNC });
  await act(async () =>
    root!.render(createElement(I18nProvider, { locale: 'en', children: inbox })),
  );
  for (let tries = 0; tries < 100 && rows().length < 3; tries += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }
  return rows().map((row) => row.textContent ?? '');
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.rejected.clear()]);
  await keepBout(keptBoutOf('duel-bout', DUELS), 1, undefined);
  await keepBout(keptBoutOf('relay-bout', FORMAT), 1, undefined);
  await db.rejected.bulkAdd([
    heldStart('duel-bout', 1),
    heldStart('relay-bout', 2),
    heldStart('unkept-bout', 3),
  ]);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe('the inbox words a held Start by its bout’s plan', () => {
  it('a series of duels says "duel"; a relay best-of and a bout with no copy say "round"', async () => {
    const [duel, relay, unkept] = await drawInbox();

    expect(duel).toContain('This duel is over. Start the next duel first.');
    expect(relay).toContain('This round is over. Start the next round first.');
    expect(unkept).toContain('This round is over. Start the next round first.');
  });
});
