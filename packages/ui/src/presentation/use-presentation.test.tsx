// @vitest-environment jsdom
import type { Presentation, PresentationStep } from '@myclash/types/presentation';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DisplayMatch } from '../types/match-events';
import { READ_LIMIT_MS, usePresentation } from './use-presentation';

/**
 * The hook asks, waits and asks again; which answer is drawn is `read-memory.ts`'s rule, tested
 * beside it. The server is a list of answers, one for each read, in order.
 */
let root: Root;
let host: HTMLDivElement;
let asked: string[];
let answers: Array<Presentation | 500 | 'hangs'>;
let loaded: string[];

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  asked = [];
  answers = [];
  loaded = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    asked.push(url);
    const answer = answers.shift() ?? 500;
    if (answer === 'hangs') {
      return new Promise((_, refuse) =>
        init.signal!.addEventListener('abort', () => refuse(new Error('aborted'))),
      );
    }
    return answer === 500
      ? new Response('{}', { status: 500 })
      : new Response(JSON.stringify(answer), { status: 200 });
  });
  vi.stubGlobal(
    'Image',
    class {
      set src(url: string) {
        loaded.push(url);
      }
    },
  );
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const FINAL: DisplayMatch = {
  id: 'final',
  status: 'scheduled',
  matchNumberLabel: null,
  redScore: 0,
  blueScore: 0,
  redSideId: 'reg-anna',
  blueSideId: 'reg-chloe',
  winnerSideId: null,
  redFighterName: 'Anna Verdier',
  blueFighterName: 'Chloé Marchand',
  redColour: null,
  blueColour: null,
  redLogoUrl: null,
  blueLogoUrl: null,
  startedAt: null,
  endedAt: null,
  presentable: true,
};

/** Anna against Chloé, Anna with this many medals. */
const says = (medals: number, text: string | null = null): Presentation => ({
  shown: true,
  red: {
    kind: 'fighter',
    givenName: 'Anna',
    familyName: 'Verdier',
    photoUrl: '/anna.png',
    club: { name: 'Salle des Trois Lames', logoUrl: '/lames.png' },
    text,
    medals,
  },
  blue: {
    kind: 'fighter',
    givenName: 'Chloé',
    familyName: 'Marchand',
    photoUrl: null,
    club: null,
    text: null,
  },
  met: null,
});

function Screen({ match, step }: { match: DisplayMatch; step: PresentationStep | null }) {
  const { answer } = usePresentation('http://api.test', match, step);
  if (answer?.red.kind !== 'fighter') return 'no numbers';
  const { medals, text } = answer.red;
  return `Anna has ${medals}${text === null ? '' : `: ${text}`}`;
}
const show = (match: DisplayMatch = FINAL, step: PresentationStep | null = null) =>
  act(async () => root.render(<Screen match={match} step={step} />));

describe('usePresentation', () => {
  it('loads the logo of each team and the photos of its Fighters', async () => {
    const member = (number: number, photoUrl: string | null) => ({
      number,
      givenName: 'Anna',
      familyName: `No${number}`,
      photoUrl,
    });
    const team = (name: string, logoUrl: string | null, photos: (string | null)[]) => ({
      kind: 'team' as const,
      name,
      colour: null,
      logoUrl,
      members: photos.map((photo, at) => member(at + 1, photo)),
    });
    answers = [
      {
        shown: true,
        red: team('Lyon Blades', '/lyon.png', ['/1.png', null, '/3.png']),
        blue: team('Dijon Sabres', null, ['/4.png']),
        met: null,
      },
    ];
    await show();
    expect(loaded).toEqual(['/lyon.png', '/1.png', '/3.png', '/4.png']);
  });

  it('asks once for the bout, before any step, and loads the photos and the logos', async () => {
    answers = [says(5)];
    await show();
    await wait(0);

    expect(asked).toEqual(['http://api.test/api/v1/matches/final/presentation']);
    expect(host.textContent).toBe('Anna has 5');
    expect(loaded).toEqual(['/anna.png', '/lames.png']);

    // The first press asks for the text. The others ask nothing.
    answers = [says(5)];
    for (const step of [1, 2, 3, 4] as const) await show({ ...FINAL }, step);
    expect(asked).toHaveLength(2);
  });

  it('asks nothing for a bout that cannot be presented, or that has started', async () => {
    await show({ ...FINAL, presentable: false });
    await show({ ...FINAL, status: 'running' });
    await wait(60_000);
    expect(asked).toEqual([]);
  });

  it('asks again 5 s after a read that failed, for as long as the bout waits', async () => {
    answers = [500, 500, says(5)];
    await show();
    await wait(4_999);
    expect(asked).toHaveLength(1);
    await wait(1);
    expect(asked).toHaveLength(2);
    await wait(5_000);
    expect(host.textContent).toBe('Anna has 5');

    answers = [500];
    await show({ ...FINAL, id: 'bronze' });
    await wait(0);
    await show({ ...FINAL, id: 'bronze', status: 'running' });
    await wait(60_000);
    expect(asked).toHaveLength(4);
  });

  // On a hall's wifi a request can hang for ever. It must not be the last one.
  it('gives a read that never answers up, and asks again', async () => {
    answers = ['hangs', says(5)];
    await show();
    await wait(READ_LIMIT_MS);
    expect(asked).toHaveLength(1);
    await wait(5_000);
    expect(host.textContent).toBe('Anna has 5');
  });

  // Case A: the text was read when the semi-final ended, and the organiser hid it since.
  it('draws no text from before the first press, and asks at once, however young the answer', async () => {
    answers = [says(5, 'A rude text.')];
    await show();
    await wait(1_000);
    answers = ['hangs'];
    await show(FINAL, 1);
    expect(asked).toHaveLength(2);
    expect(host.textContent).toBe('Anna has 5');

    // The read fails: the text stays away, and it is asked for again.
    answers = [says(5, 'Left-handed.')];
    await wait(READ_LIMIT_MS);
    expect(host.textContent).toBe('Anna has 5');
    await wait(5_000);
    expect(host.textContent).toBe('Anna has 5: Left-handed.');
  });

  // Case B: "Stop", then "Present" a few seconds later.
  it('asks again when the table stops and presents again', async () => {
    answers = [says(5), says(5, 'A rude text.')];
    await show();
    await show(FINAL, 1);
    await wait(0);
    expect(host.textContent).toBe('Anna has 5: A rude text.');

    await show(FINAL, null);
    answers = ['hangs'];
    await show(FINAL, 1);
    expect(asked).toHaveLength(3);
    expect(host.textContent).toBe('Anna has 5');
  });

  it('asks again every 10 seconds while a step is on the screen: a hidden text goes', async () => {
    answers = [says(5), says(5, 'A rude text.'), says(5, 'A rude text.'), says(5)];
    await show();
    await show(FINAL, 1);
    await wait(9_999);
    expect(asked).toHaveLength(2);
    await wait(1);
    expect(asked).toHaveLength(3);
    // A press in between does not start the ten seconds again.
    await wait(6_000);
    await show(FINAL, 2);
    await wait(4_000);
    expect(asked).toHaveLength(4);
    expect(host.textContent).toBe('Anna has 5');
  });

  it('asks nothing more before the first press, after "Stop", or once the bout has started', async () => {
    answers = [says(5), says(5)];
    await show();
    await wait(60_000);
    expect(asked).toHaveLength(1);
    await show(FINAL, 1);
    await wait(5_000);
    await show(FINAL, null);
    await wait(60_000);
    expect(asked).toHaveLength(2);

    answers = [says(5)];
    await show(FINAL, 1);
    await wait(5_000);
    await show({ ...FINAL, status: 'running' }, null);
    await wait(60_000);
    expect(asked).toHaveLength(3);
  });
});
