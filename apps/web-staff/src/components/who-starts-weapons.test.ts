// @vitest-environment jsdom
/**
 * The weapon label in the picker's lists (slice 7c; ruling 1334; Calls 64, 65): the one `SideList`
 * draws "Who starts?", "Who fights?", "Change fighter", "Wrong Fighter" and "Swap due", so each
 * entry shows the label of the number it goes on as. A copy of the bout kept before 7c draws none.
 * Drawn on the server renderer, in English.
 *
 * Lyon: Anna 1, Ben 2, Chloé 3 (or seat 3 empty), Dan a Reserve. Paris: Xavier 1, Yann 2, Zoé 3.
 * The list: 1 Longsword, 2 Rapier, 3 Sabre.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BoutTeam, DeclaredOrders } from '@myclash/types/lineups';
import { describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from './MatchView';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import type { UnionRow } from '../offline/kept-lineups';
import { questionOf, type SideQuestion, type WhoStartsOccasion } from '../lib/fighter-picker';
import { SideList } from './WhoStartsDialog';

vi.mock('@myclash/next-i18n/client', async () => {
  const { createTranslator } = await import('@myclash/i18n/runtime');
  const { messages } = await import('@myclash/i18n/staff');
  const t = createTranslator(messages.en);
  return { useI18n: () => ({ t }) };
});

const LABELS = ['Longsword', 'Rapier', 'Sabre'];
const LYON = 'team-lyon';
const member = (name: string, position: number | null) => ({
  teamSlotId: `slot-${name}`,
  position,
  name,
});
const LYON_TEAM: BoutTeam = {
  size: 3,
  members: [member('Anna', 1), member('Ben', 2), member('Chloé', 3), member('Dan', null)],
};
const LYON_GAP: BoutTeam = {
  size: 3,
  members: [member('Anna', 1), member('Ben', 2), member('Dan', null)],
};
const PARIS_TEAM: BoutTeam = {
  size: 3,
  members: [member('Xavier', 1), member('Yann', 2), member('Zoé', 3)],
};
const bout = (redTeam = LYON_TEAM): MatchInfo => ({
  ...TEAM_BOUT,
  redTeam,
  blueTeam: PARIS_TEAM,
  seatWeapons: LABELS,
});

let turn = 0;
const on = (name: string, position: number, duel?: number): UnionRow => ({
  teamId: LYON,
  turn: ++turn,
  position,
  teamSlotId: `slot-${name}`,
  name,
  removed: false,
  occurredAt: new Date(Date.parse('2026-12-10T10:00:00.000Z') + turn * 1000).toISOString(),
  voided: false,
  ...(duel === undefined ? {} : { duel }),
});
const LYON_ORDER: DeclaredOrders = {
  clientUuid: 'pair',
  recordedAt: '2026-12-10T09:00:00.000Z',
  teams: [
    {
      teamId: LYON,
      places: [3, 1, 2].map((position) => {
        const name = ['Anna', 'Ben', 'Chloé'][position - 1]!;
        return { position, teamSlotId: `slot-${name}`, name, removed: false };
      }),
    },
  ],
};

/** The side's list, drawn. */
function sideHost(side: SideQuestion) {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    createElement(SideList, { side, chosen: side.chosen, onPick: () => undefined }),
  );
  return host;
}

/** Each entry of the drawn side: its words, its label (null: none) and whether it is the pick. */
function drawn(side: SideQuestion) {
  return [...sideHost(side).querySelectorAll('[data-testid="who-starts-entry"]')].map((entry) => {
    const mark = entry.querySelector('[data-testid="pad-weapon"]');
    return {
      text: entry.textContent,
      weapon: mark?.textContent ?? null,
      quiet: mark?.className.includes('text-foreground-secondary') ?? null,
      chosen: entry.getAttribute('aria-checked') === 'true',
    };
  });
}

const sideOf = (match: MatchInfo, rows: UnionRow[], occasion: WhoStartsOccasion, corner = 'red') =>
  questionOf(match, rows, occasion, {}, occasion.kind === 'duel' ? LYON_ORDER : null)!.sides.find(
    (side) => side.corner === corner,
  )!;
const entry = (side: SideQuestion, name: string) =>
  drawn(side).find((one) => one.text?.includes(name));

describe("the label in a team's list", () => {
  it('"Who starts?": Anna Longsword; Dan, no number yet, as 1 and Longsword; Fighter 3 Sabre', () => {
    const side = sideOf(bout(LYON_GAP), [], { kind: 'start' });

    expect(drawn(side).map(({ text, weapon }) => [text, weapon])).toEqual([
      ['1AnnaLongsword', 'Longsword'],
      ['2BenRapier', 'Rapier'],
      ['3Fighter 3Sabre', 'Sabre'],
      ['DanReserve · goes on as number 1Longsword', 'Longsword'],
    ]);
  });

  // Ruling 1282: Dan took 1 for Anna, Anna came back, Ben (2) is on. 2 would read "Rapier".
  it('"Change fighter": Dan keeps the number he first took, and its label', () => {
    turn = 0;
    const rows = [on('Anna', 1), on('Dan', 1), on('Anna', 1), on('Ben', 2)];
    const side = sideOf(bout(), rows, { kind: 'change', corner: 'red' });

    expect(entry(side, 'Dan')).toMatchObject({
      text: 'DanReserve · goes on as number 1Longsword',
      weapon: 'Longsword',
    });
  });

  // Call 64: Lyon's Order puts Chloé (3) at place 1; Paris has no Order, so duel 1 is its number 1.
  it('"Who fights? Duel 1 of 3": each side the label of its own number', () => {
    const lyon = sideOf(bout(), [], { kind: 'duel', duel: 1, rounds: 3 });
    const paris = sideOf(bout(), [], { kind: 'duel', duel: 1, rounds: 3 }, 'blue');

    expect(entry(lyon, 'Chloé')).toMatchObject({ weapon: 'Sabre', chosen: true, quiet: false });
    expect(entry(lyon, 'Dan')).toMatchObject({
      text: 'DanReserve · goes on as number 3Sabre',
      weapon: 'Sabre',
      quiet: true,
    });
    expect(entry(paris, 'Xavier')).toMatchObject({ weapon: 'Longsword', chosen: true });
  });

  it('"Wrong Fighter" and "Swap due" lists show it too', () => {
    turn = 0;
    const duelRows = [on('Chloé', 3, 1)];
    const wrong = sideOf(bout(), duelRows, { kind: 'wrong', corner: 'red', duel: 1, rounds: 3 });
    expect(entry(wrong, 'Dan')?.weapon).toBe('Longsword');

    const swap: WhoStartsOccasion = {
      kind: 'swap',
      corners: [{ color: 'red', due: { key: 'k', k: 1 } }],
    };
    const due = sideOf(bout(), [on('Anna', 1)], swap);
    expect(drawn(due).map(({ weapon }) => weapon)).toEqual([
      'Longsword',
      'Rapier',
      'Sabre',
      'Longsword',
    ]);
  });

  // A tablet has no hover: the whole name wraps inside its fixed column, never cut.
  it('a long name keeps its column and wraps in it, whole on screen', () => {
    const long = 'Sword and buckler, the long form of the old manuscripts, with a cloak'.repeat(2);
    const side = sideOf({ ...bout(), seatWeapons: [long] }, [], { kind: 'start' });
    const mark = sideHost(side).querySelector('[data-testid="pad-weapon"]')!;

    expect(mark.textContent).toBe(long);
    expect(mark.className.split(' ')).toEqual(
      expect.arrayContaining(['w-28', 'shrink-0', 'break-words']),
    );
    expect(mark.className.split(' ')).not.toContain('truncate');
  });

  it('a number with no label still draws the empty column: 1 Longsword, 2 none, 3 Sabre', () => {
    const side = sideOf({ ...bout(LYON_GAP), seatWeapons: ['Longsword', null, 'Sabre'] }, [], {
      kind: 'start',
    });
    const entries = [...sideHost(side).querySelectorAll('[data-testid="who-starts-entry"]')];

    expect(drawn(side).map(({ weapon }) => weapon)).toEqual([
      'Longsword',
      null,
      'Sabre',
      'Longsword',
    ]);
    // Each entry ends with the 7rem column: Ben's (number 2) is the empty one.
    expect(entries.map((one) => one.lastElementChild?.className.split(' '))).toEqual(
      entries.map(() => expect.arrayContaining(['w-28', 'shrink-0'])),
    );
    expect(entries[1]!.lastElementChild!.textContent).toBe('');
  });

  it('a copy kept before 7c (no field) draws no label, and the list is as before', () => {
    const old: MatchInfo = { ...TEAM_BOUT, redTeam: LYON_GAP, blueTeam: PARIS_TEAM };
    const side = sideOf(old, [], { kind: 'start' });

    expect(drawn(side).map(({ text, weapon }) => [text, weapon])).toEqual([
      ['1Anna', null],
      ['2Ben', null],
      ['3Fighter 3', null],
      ['DanReserve · goes on as number 1', null],
    ]);
    expect(sideHost(side).querySelector('.w-28'), 'no label column').toBeNull();
  });
});
