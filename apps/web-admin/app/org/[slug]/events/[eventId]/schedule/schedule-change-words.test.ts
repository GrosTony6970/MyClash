import { describe, expect, it } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import type { ScheduleChangeSummary } from '@myclash/types';
import { changeText, messageText, type NamedBout } from './schedule-change-words';

const en = createTranslator(getMessages('en'));
const fr = createTranslator(getMessages('fr'));

const bout = (n: number, pool: string | null = 'A'): NamedBout => ({
  id: `m-${n}`,
  roundCode: `LSW-P${pool ?? 'X'}-M${n}`,
  matchNumberLabel: `M${n}`,
  poolId: pool && `pool-${pool}`,
  poolName: pool && `Pool ${pool}`,
});
const BOUTS = [bout(1), bout(2), bout(3, 'B'), bout(4), bout(5)];
const lunch = {
  id: 'lunch',
  blockType: 'break' as const,
  label: null,
  nameKind: 'lunch' as const,
  competitionId: null,
};
const change = (over: Partial<ScheduleChangeSummary>): ScheduleChangeSummary => ({
  id: 'c-1',
  kind: 'place',
  boutIds: [],
  bouts: 'moved',
  bars: [],
  goesTo: { dayIndexes: [], starts: [] },
  ...over,
});

describe('changeText', () => {
  it.each<[Partial<ScheduleChangeSummary>, string, string]>([
    [{ boutIds: ['m-1'] }, 'LSW-PA-M1 moved', 'déplacement : LSW-PA-M1'],
    [{ boutIds: ['m-1', 'm-2'] }, '2 bouts of Pool A moved', 'déplacement : 2 combats de Pool A'],
    [{ boutIds: ['m-1', 'm-3'] }, '2 bouts moved', 'déplacement : 2 combats'],
    // One of the two is not on this board: no Pool is claimed for both.
    [{ boutIds: ['m-1', 'm-99'] }, '2 bouts moved', 'déplacement : 2 combats'],
    [{ boutIds: ['m-99'] }, '1 bout moved', 'déplacement : 1 combat'],
    [{ boutIds: ['m-1'], bouts: 'placed' }, 'LSW-PA-M1 placed', 'placement : LSW-PA-M1'],
    [{ boutIds: ['m-1'], bouts: 'taken_off' }, 'LSW-PA-M1 taken off', 'retrait : LSW-PA-M1'],
    [{ kind: 'free', boutIds: ['m-1'] }, 'LSW-PA-M1 freed', 'libération : LSW-PA-M1'],
    [{ kind: 'run', boutIds: ['m-1'] }, 'LSW-PA-M1 moved', 'déplacement : LSW-PA-M1'],
    [
      { kind: 'run', boutIds: ['m-1'], bouts: 'length' },
      'new length of LSW-PA-M1',
      'nouvelle durée : LSW-PA-M1',
    ],
    [
      { kind: 'group', boutIds: ['m-1'], bouts: 'placed' },
      'LSW-PA-M1 placed',
      'placement : LSW-PA-M1',
    ],
    [{ kind: 'add_bar', bars: [lunch] }, 'Lunch break added', 'ajout de « Pause déjeuner »'],
    [
      { kind: 'edit_bar', bars: [lunch] },
      'Lunch break changed',
      'modification de « Pause déjeuner »',
    ],
    [
      { kind: 'delete_bar', bars: [lunch] },
      'Lunch break deleted',
      'suppression de « Pause déjeuner »',
    ],
    [{ kind: 'delay' }, 'rest of the day moved', 'décalage du reste de la journée'],
    [{ kind: 'save_programme' }, 'programme saved', 'enregistrement du programme'],
    [{ kind: 'generate' }, 'grid generated', 'génération de la grille'],
    [{ kind: 'reset' }, 'schedule reset', 'réinitialisation du planning'],
  ])('%j', (over, english, french) => {
    expect(changeText(change(over), BOUTS, en)).toBe(english);
    expect(changeText(change(over), BOUTS, fr)).toBe(french);
  });
});

it('names the round of a Pool, as the rest of the board does', () => {
  const second = [bout(1), bout(2)].map((one) => ({ ...one, poolRound: 2 }));
  expect(changeText(change({ boutIds: ['m-1', 'm-2'] }), second, en)).toBe(
    '2 bouts of Pool A · Round 2 moved',
  );
});

describe('messageText', () => {
  const of = change({ kind: 'delete_bar', bouts: null, bars: [lunch] });
  const answered = (answer: Parameters<typeof messageText>[0] & { kind: 'answer' }) =>
    messageText(answer, BOUTS, en);

  it('says what went away, as a sentence', () => {
    expect(messageText({ kind: 'removed', change: of }, BOUTS, en)).toBe('Lunch break deleted.');
    expect(messageText({ kind: 'removed', change: of }, BOUTS, fr)).toBe(
      'Suppression de « Pause déjeuner ».',
    );
  });

  it('names the bouts that stayed, three of them, then counts', () => {
    const kept = ['m-1', 'm-2', 'm-3', 'm-4', 'm-5'];
    expect(answered({ kind: 'answer', change: of, answer: { answer: 'done', kept } })).toBe(
      'Already started, so left in place: LSW-PA-M1, LSW-PA-M2, LSW-PB-M3 +2.',
    );
  });

  it('names the bar and the bouts that somebody changed', () => {
    const answer = { answer: 'changed' as const, bars: ['lunch'], bouts: ['m-1'] };
    expect(answered({ kind: 'answer', change: of, answer })).toBe(
      'This was changed since, so nothing moved: Lunch break, LSW-PA-M1.',
    );
    // A bout this board does not know: its number, never its id.
    const unknown = { answer: 'changed' as const, bars: [], bouts: ['m-99'] };
    expect(answered({ kind: 'answer', change: of, answer: unknown })).toContain(': 1 bout.');
  });

  it('says the others in both languages', () => {
    for (const t of [en, fr]) {
      const said = [
        messageText({ kind: 'unread' }, BOUTS, t),
        messageText({ kind: 'answer', change: of, answer: { answer: 'gone' } }, BOUTS, t),
        messageText({ kind: 'answer', change: of, answer: { answer: 'none' } }, BOUTS, t),
      ];
      expect(new Set(said).size).toBe(3);
      for (const text of said) expect(text).not.toMatch(/\[|\{/);
    }
  });
});
