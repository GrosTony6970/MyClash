/**
 * The swap cue on the bout screen (slice 3a, calls 8, 16 and 17): the screens' side. The rules are
 * `lib/swap-cue.test.ts`. web-staff has no React test setup, so the wiring is read as text (as
 * `clock-on-tablet.screens.test.ts`), the buttons are drawn on the server renderer with the words
 * stood in, and the Start that deletes the answers is shown in two halves: the store, then the
 * read's dependencies.
 */
import 'fake-indexeddb/auto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readSwapAnswers } from '../hooks/useSwapAnswers';
import { answerSwap } from '../offline/swap-answers';
import { clearAll } from '../offline/sync.lineup.fixtures';
import { addPress } from '../offline/sync.press.fixtures';
import { ChangeFighterButton } from './ChangeFighterButton';
import { SwapDoneButton } from './SwapDoneButton';

vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key}(${Object.values(values).join(',')})` : key,
  }),
}));

const src = join(__dirname, '..');
const read = (...path: string[]) => readFileSync(join(src, ...path), 'utf8');
const view = read('components', 'MatchView.tsx');
const controls = read('components', 'ScoringCenterControls.tsx');
const answersHook = read('hooks', 'useSwapAnswers.ts');
const swapDone = read('components', 'SwapDoneButton.tsx');
const count = (source: string, text: string) => source.split(text).length - 1;
const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

describe('the Start reads the answers again (call 13)', () => {
  beforeEach(clearAll);

  it('the store: a Start of the bout deletes the answers the hook reads', async () => {
    await answerSwap('m1', [{ key: 'team-lyon:r1:s0', k: 1 }]);
    expect(await readSwapAnswers('m1')).toEqual({
      matchId: 'm1',
      answers: { 'team-lyon:r1:s0': 1 },
    });

    await addPress('start', 'm1', 0);

    expect(await readSwapAnswers('m1')).toEqual({ matchId: 'm1', answers: {} });
  });

  it("the screen: the read follows the pad clock's press tick and its own reread", () => {
    expect(answersHook).toContain('}, [matchId, pressTick, tick, enabled]);');
    expect(answersHook).toContain('const reread = useCallback(() => setTick((n) => n + 1), []);');
    // T7 review Minor 3: a Fighter's bout reads nothing (`useSwapAnswers.test.ts`).
    expect(view).toContain(
      'const swapAnswers = useSwapAnswers(match.id, padClock.pressTick, bothTeams(match));',
    );
    expect(read('hooks', 'usePadClock.ts')).toContain(
      'return { presses, held, endScore, pressed, pressTick };',
    );
  });
});

describe('the bout screen', () => {
  it('reads the answers once, above the picker; the cue once, below the rounds', () => {
    expect(count(view, 'useSwapAnswers(')).toBe(1);
    expect(view.indexOf('useSwapAnswers(')).toBeLessThan(view.indexOf('useFighterPicker('));
    expect(count(view, 'useSwapCue(')).toBe(1);
    expect(view.indexOf('useSwapCue(')).toBeGreaterThan(view.indexOf('usePadRounds('));
  });

  it("hands the cue the clock's level steps, never the board's `levelApplied` (call 11)", () => {
    const call = view.slice(
      view.indexOf('useSwapCue('),
      view.indexOf('});', view.indexOf('useSwapCue(')),
    );
    expect(call).toContain('levelSteps,');
    expect(call).toContain('answers: swapAnswers.answers,');
    // `levelApplied` is the level chain's own: it is never handed to a swap function.
    expect(count(view, 'levelApplied')).toBe(2);
    expect(view).not.toMatch(/swap\w*\([^)]*levelApplied/i);
  });

  it('rings the beep once, in the centre column, where time ticks', () => {
    expect(count(controls, 'useSwapBeep(')).toBe(1);
    expect(controls).toContain('useSwapBeep(swapBout, clockState, elapsedMs);');
    expect(view).toContain('swapBout={swapCue.bout}');
  });

  it('lights "Change fighter" on a named side, and gives a nameless side "Swap done"', () => {
    expect(view).toContain('due={swapCue.light[corner] !== null}');
    expect(view).toMatch(
      /const swapDoneOf = \(corner: PickerCorner\) =>\s+swapDoneCorners\(match, matchFormat\)\.includes\(corner\) && \(\s+<SwapDoneButton/,
    );
    expect(view).toContain("swapDone={swapDoneOf('red')}");
    expect(view).toContain("swapDone={swapDoneOf('blue')}");
    expect(view).toContain('reread={swapAnswers.reread}');
    expect(read('components', 'ScoringColumn.tsx')).toContain('{!readOnly && swapDone}');
  });

  it('"Swap done" reads the answers again after it wrote one', () => {
    const write = swapDone.indexOf('await answerSwap(matchId, [swap]);');
    expect(write).toBeGreaterThan(0);
    expect(swapDone.indexOf('reread();', write)).toBeGreaterThan(write);
  });

  // Review pass 4: the rule is read only inside `@myclash/types/team-swap` (`ruleInForce`). T7
  // review Minor 6: the name anywhere in code (a destructuring reads it too), comments stripped.
  it('no source file of the pad reads the rule itself', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(path);
      }
    };
    walk(src);
    expect(files.length).toBeGreaterThan(100);
    const code = (path: string) =>
      readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    const readers = files.filter((path) => /\bteamSwap\b/.test(code(path)));
    expect(readers).toEqual([]);
  });
});

describe('the buttons', () => {
  const swapDoneButton = (due: { key: string; k: number } | null) =>
    renderToStaticMarkup(
      createElement(SwapDoneButton, {
        matchId: 'm1',
        teamName: 'Paris',
        due,
        reread: () => undefined,
        onFailed: () => undefined,
      }),
    );

  it('"Swap done" is enabled only while a swap is due, and says so in words', () => {
    const idle = swapDoneButton(null);
    expect(idle).toContain('disabled=""');
    expect(idle).not.toContain('pad.swap.due<');
    const due = swapDoneButton({ key: 'team-paris:r1:s0', k: 1 });
    expect(due).not.toContain('disabled=""');
    expect(due).toContain('>pad.swap.due</p>');
    expect(due).toContain('aria-label="pad.swap.doneFor(Paris)"');
  });

  it('"Swap done" names its "Swap due" line to a screen reader while a swap is due', () => {
    const due = swapDoneButton({ key: 'team-paris:r1:s0', k: 1 });
    const id = /<p id="([^"]+)" data-testid="swap-due"/.exec(due)?.[1];
    expect(id).toBeTruthy();
    expect(due).toContain(`aria-describedby="${id}"`);
    expect(swapDoneButton(null)).not.toContain('aria-describedby');
  });

  it('a lit "Change fighter" reads "Swap due"', () => {
    const button = (due: boolean) =>
      renderToStaticMarkup(
        createElement(ChangeFighterButton, {
          teamName: 'Lyon',
          live: true,
          due,
          onTap: () => undefined,
        }),
      );
    expect(button(false)).toContain('>pad.changeFighter.button</button>');
    expect(button(true)).toContain('>pad.swap.due</button>');
    expect(button(true)).toContain('aria-label="pad.swap.dueFor(Lyon)"');
  });

  it('says it in English and in French', () => {
    expect(en('pad.swap.due')).toBe('Swap due');
    expect(en('pad.swap.doneFor', { team: 'Paris' })).toBe('Swap done for Paris');
    expect(fr('pad.swap.done')).toBe('Changement fait');
    expect(fr('pad.swap.dueFor', { team: 'Lyon' })).toBe(
      'Changement dû pour Lyon : changer de combattant',
    );
  });
});
