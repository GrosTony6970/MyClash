// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_SCORING_CONFIG } from '@myclash/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildUnifiedTimeline } from '../utils/exchange-timeline';
import { MatchTimeline } from './MatchTimeline';

/** `onPick`: a click on a row says its number (ruling 1967). A caller without it keeps the list it had. */
const events = buildUnifiedTimeline({
  corrections: [],
  exchanges: [
    {
      id: 'hit-1',
      sequence: 1,
      type: 'clean',
      voided: false,
      occurredAt: '2026-12-26T10:01:00.000Z',
      clockTimeMs: 5_000,
      scoringSide: 'red',
      scoreDelta: 1,
    },
  ],
  penalties: [],
  protests: [
    {
      id: 'protest-1',
      client_uuid: 'uuid-protest-1',
      match_id: 'match-1',
      registration_id: 'reg-marc',
      team_id: null,
      sequence: 1,
      round_number: 1,
      clock_time_ms: 9_000,
      occurred_at: '2026-12-26T10:02:00.000Z',
      voided: false,
    },
  ],
  redName: 'Léa Fontaine',
  blueName: 'Marc Petit',
  redSideId: 'reg-lea',
  blueSideId: 'reg-marc',
  t: (key) => key,
  config: DEFAULT_SCORING_CONFIG,
});

const list = (more: { onPick?: (n: number) => void; onHighlightChange?: () => void } = {}) => (
  <MatchTimeline
    events={events}
    identity="match-1"
    armed={false}
    scale="page"
    redColour={null}
    blueColour={null}
    t={(key) => key}
    {...more}
  />
);

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('a click on a row of the list', () => {
  it('says the number of its hit; a protest has none, and a mouse that passes says nothing', () => {
    const onPick = vi.fn();
    act(() => root.render(list({ onPick })));
    const [protest, hit] = [...host.querySelectorAll('li')];
    act(() => void hit!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => protest!.click());
    expect(onPick).not.toHaveBeenCalled();
    act(() => hit!.click());
    expect(onPick.mock.calls).toEqual([[1]]);
  });

  it('does nothing for a caller that does not ask for it: the same markup, the same highlight', () => {
    expect(renderToStaticMarkup(list({ onPick: vi.fn() }))).toBe(renderToStaticMarkup(list()));
    const onHighlightChange = vi.fn();
    act(() => root.render(list({ onHighlightChange })));
    act(() => host.querySelectorAll('li')[1]!.click());
    expect(onHighlightChange).not.toHaveBeenCalled();
  });
});
