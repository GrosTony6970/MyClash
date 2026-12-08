// @vitest-environment jsdom
/**
 * The resume warning names its End by what it ends (B7 review, open point 1): the round of a
 * best-of bout, the duel of a series of duels, the bout of any other. Its sentence asks the same
 * thing as its button. Drawn in jsdom with the words stood in by their key.
 *
 * First the anti-goal: a best-of bout keeps "End round".
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResumeGuardDialog } from './MatchPauseDialogs';

vi.mock('@myclash/next-i18n/client', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root;
beforeEach(() => {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

function drawWarning(endsRound: boolean, duels: boolean) {
  act(() =>
    root.render(
      createElement(ResumeGuardDialog, {
        open: true,
        onClose: () => undefined,
        onContinue: () => undefined,
        endsRound,
        duels,
        onEnd: () => undefined,
      }),
    ),
  );
}

const text = () => document.querySelector('[role="dialog"]')?.textContent ?? '';
const buttons = () =>
  [...document.querySelectorAll('[role="dialog"] button')].map((b) => b.textContent);

describe('the resume warning', () => {
  it('a best-of bout: "End round", and the sentence asks to end the round', () => {
    drawWarning(true, false);

    expect(buttons()).toContain('scoring.rounds.endRound');
    expect(text()).toContain('scoring.resumeGuard.messageRound');
    expect(text()).not.toMatch(/duel/i);
  });

  it('a series of duels: "End duel", and the sentence asks to end the duel', () => {
    drawWarning(true, true);

    expect(buttons()).toContain('scoring.rounds.endDuel');
    expect(text()).toContain('scoring.resumeGuard.messageDuel');
    expect(text()).not.toContain('scoring.rounds.endRound');
    expect(text()).not.toContain('scoring.resumeGuard.messageRound');
  });

  it('a bout of one round: "End match"', () => {
    drawWarning(false, false);

    expect(buttons()).toContain('scoring.resumeGuard.endMatch');
    expect(text()).toContain('scoring.resumeGuard.message');
    expect(text()).not.toMatch(/round|duel/i);
  });
});
