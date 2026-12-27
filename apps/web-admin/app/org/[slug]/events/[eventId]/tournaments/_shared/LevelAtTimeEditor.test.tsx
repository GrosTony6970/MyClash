import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LevelAtTimeEditor,
  levelChainsAreValid,
  type LevelAtTimeChains,
} from './LevelAtTimeEditor';

/**
 * Two traps of the level-at-time editor. The Pool chain is "Record a draw"; the organiser adds a step
 * under it, the hint says "play on", and at time the bout is a draw: the step was never played. And
 * "Record a draw" was offered for the bracket, where nobody then goes on to the next round.
 */
const DRAW = { kind: 'draw' } as const;
const SUDDEN = { kind: 'sudden_death' } as const;
const CHAINS: LevelAtTimeChains = { pool: [DRAW], bracket: [SUDDEN], finals: [SUDDEN] };

let root: Root;
let chains: LevelAtTimeChains;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});

async function show(value: LevelAtTimeChains, bracketMayDraw = false) {
  function Host() {
    const [state, setState] = useState(value);
    chains = state;
    return (
      <LevelAtTimeEditor
        value={state}
        bracketMayDraw={bracketMayDraw}
        onChange={setState}
        t={(key) => key.split('.').at(-1)!}
      />
    );
  }
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<Host />));
}
const box = (phase: string) =>
  document.querySelector<HTMLSelectElement>(`select[aria-label="${phase}"]`)!;
const offered = (phase: string) => [...box(phase).options].map((o) => o.value);
const press = async (label: string, index = 0) => {
  const buttons = [...document.querySelectorAll('button')].filter(
    (b) => b.textContent === label || b.getAttribute('aria-label') === label,
  );
  await act(async () => buttons[index]!.click());
};

describe('the level-at-time editor', () => {
  it('puts a new step before the draw that ends the bout', async () => {
    await show(CHAINS);
    await press('+ levelAddStep');
    expect(chains.pool).toEqual([SUDDEN, DRAW]);
    expect(levelChainsAreValid(chains, false)).toBe(true);
  });

  it('says so when a step is moved under the draw, and holds the save', async () => {
    await show({ ...CHAINS, pool: [SUDDEN, DRAW] });
    await press('levelMoveStepDown');
    expect(chains.pool).toEqual([DRAW, SUDDEN]);
    expect(document.body.textContent).toContain('levelNothingAfterDraw');
    expect(levelChainsAreValid(chains, false)).toBe(false);
  });

  it('offers no draw for the bracket and the finals, but in a series of duels', async () => {
    await show(CHAINS);
    expect(offered('levelAtTimePool')).toContain('draw');
    expect(offered('levelAtTimeBracket')).not.toContain('draw');
    expect(offered('levelAtTimeFinals')).not.toContain('draw');
    await act(async () => root.unmount());
    await show(CHAINS, true);
    expect(offered('levelAtTimeBracket')).toContain('draw');
  });

  it('shows a draw stored for the bracket as it is, and says what is wrong', async () => {
    await show({ ...CHAINS, bracket: [DRAW] });
    expect(box('levelAtTimeBracket').value).toBe('draw');
    expect(document.body.textContent).toContain('levelNoDrawInBracket');
    expect(levelChainsAreValid(chains, false)).toBe(false);
    expect(levelChainsAreValid(chains, true)).toBe(true);
  });
});
