// @vitest-environment jsdom
/**
 * The pad's presentation control, when it changes under the hand of the table referee: where the focus
 * goes, what a screen reader hears, and the place that it leaves at the Start. Its words and its presses
 * are in `presentation-control.screens.test.ts`.
 */
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  draw,
  words,
  region,
  place,
  button,
  tap,
  serverAnswers,
  refusal,
  host,
  readStep,
} from './presentation-control.fixtures';

describe('the focus, when a button gives way to another', () => {
  /** With the keyboard: Enter on the button that has the focus is a click. */
  async function pressWithTheFocus(name: string) {
    button(name).focus();
    await tap(name);
  }

  it('goes to the next step’s button at the first press, and to "Present" after "Stop"', async () => {
    await draw();
    await pressWithTheFocus('Present the Fighters');
    expect(document.activeElement).toBe(button('Next: Chloé Marchand'));
    await pressWithTheFocus('Stop');
    expect(document.activeElement).toBe(button('Present the Fighters'));
  });

  // Not to "Back": one more Enter would take the hall a step back.
  it('stays in the control at the last step, on no button', async () => {
    await draw({ match: { presentationStep: 3 } });
    await pressWithTheFocus('Next: comparison');
    expect(document.activeElement).toBe(host.querySelector('[role="group"]'));
    await pressWithTheFocus('Back');
    expect(document.activeElement).toBe(button('Back'));
  });

  it('is not taken from elsewhere on the pad by a step that a read brings', async () => {
    await draw({ match: { presentationStep: 3 } });
    await act(async () => readStep(4));
    expect(document.activeElement).toBe(document.body);
  });
});

describe('what a screen reader hears', () => {
  it('one region, there before its first word, says each step and each refusal', async () => {
    await draw();
    const heard = region();
    expect(heard).not.toBeNull();
    expect(heard!.textContent).toBe('');
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);

    await tap('Present the Fighters');
    expect(region()).toBe(heard);
    expect(heard!.textContent).toBe('On the screen: Anna Verdier');
    serverAnswers(refusal(500));
    await tap('Next: Chloé Marchand');
    expect(heard!.textContent).toBe(
      'On the screen: Anna VerdierThe server did not answer. Try again.',
    );
    serverAnswers(() => Response.json({ presentationStep: null }));
    await tap('Stop');
    expect(region()).toBe(heard);
    expect(heard!.textContent).toBe('');
  });
});

/** A quick second tap on the Start, or on a halt, must not land on "End match", which would move up under it. */
describe('the place of the control, once the clock runs', () => {
  const HEIGHT = 57;
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(HEIGHT);
  });

  it('stays, empty, from the Start to the end of the bout, through its halts', async () => {
    await draw({ match: { presentationStep: 2 } });
    await draw({ boutStatus: 'running' });
    expect(words()).toEqual([]);
    expect(host.textContent).toBe('');
    expect(place()?.style.height).toBe(`${HEIGHT}px`);
    expect(place()?.getAttribute('aria-hidden')).toBe('true');

    for (const boutStatus of ['paused', 'running']) {
      await draw({ boutStatus });
      expect(place()?.style.height).toBe(`${HEIGHT}px`);
    }
    await draw({ boutStatus: 'completed' });
    expect(host.innerHTML).toBe('');
    // Reopened: the finger is on nothing of it any more.
    await draw({ boutStatus: 'paused' });
    expect(host.innerHTML).toBe('');
  });

  it.each(['running', 'paused'])(
    'is not there on a pad that opens a %s bout',
    async (boutStatus) => {
      await draw({ boutStatus });
      expect(host.innerHTML).toBe('');
    },
  );

  it('is not there when the control went before the Start', async () => {
    await draw();
    await draw({ match: { presentable: false } });
    expect(host.innerHTML).toBe('');
    await draw({ match: { presentable: false }, boutStatus: 'running' });
    expect(host.innerHTML).toBe('');
  });

  it('is not the next bout’s, which runs already', async () => {
    await draw();
    await draw({ match: { id: 'bronze' }, boutStatus: 'running' });
    expect(host.innerHTML).toBe('');
  });
});
