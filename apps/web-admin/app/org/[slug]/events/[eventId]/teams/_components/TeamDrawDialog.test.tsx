import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, EVENTS_READ } from '../../archived-page.fixtures';
import {
  READS,
  TEAMS,
  body,
  closePage,
  dialog,
  listReads,
  open,
  press,
  refused,
  sent,
  settle,
  type Answer,
} from '../teams-page.fixtures';

/**
 * "Draw teams" on the Teams page (multi-weapon slice 5, D15, D16). Marc ticks the people of his
 * Event, sorts them by rating, moves one by hand, and draws teams of three in a snake. Invented
 * names.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/teams',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

afterEach(closePage);

const CANDIDATES = `${TEAMS}/draw-candidates`;
const person = (personId: string, name: string, rating: number | null) => ({
  personId,
  name,
  clubLabel: 'Lyon AMHE',
  rating,
});
const SEVEN = [
  person('p-anna', 'Anna Martin', 1640),
  person('p-yann', 'Yann Petit', 1580),
  person('p-cleo', 'Cleo Roux', 1500),
  person('p-dan', 'Dan Blanc', null),
  person('p-eve', 'Eve Noir', null),
  person('p-fay', 'Fay Vert', null),
  person('p-gil', 'Gil Gris', null),
];
const LIST = { size: 3, weapon: 'Longsword', ratingsRead: true, people: SEVEN };
const RAPIER_LIST = { ...LIST, weapon: 'Rapier', people: [...SEVEN].reverse() };
const DRAW_READS = {
  ...READS,
  [CANDIDATES]: LIST,
  [`${CANDIDATES}?weapon=Rapier`]: RAPIER_LIST,
  '/api/v1/weapons?active=true': [{ name: 'Longsword' }, { name: 'Rapier' }],
};
const DRAWN_DATA = { teamIds: ['team-a', 'team-b'], leftOver: ['p-gil'], ratingsNotRead: false };
const DRAWN = { ok: true, data: DRAWN_DATA } as Answer;

async function openDraw(
  reads: Record<string, unknown> = DRAW_READS,
  answer: Answer = DRAWN,
  locale: 'en' | 'fr' = 'en',
) {
  await open(reads, answer, locale);
  await press(locale === 'en' ? 'Draw teams' : 'Tirer les équipes');
}
const rows = () => [...dialog()!.querySelectorAll<HTMLElement>('[data-testid="draw-row"]')];
const names = () => rows().map((row) => row.querySelector('label')!.textContent);
const preview = () => dialog()!.querySelector('[data-testid="draw-preview"]')?.textContent;
const drawButton = () =>
  [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Draw')!;
async function untick(name: string) {
  const row = rows().find((r) => r.textContent?.includes(name))!;
  await act(async () => row.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
}
async function pickWeapon(value: string) {
  const select = dialog()!.querySelector('select')!;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const candidateReads = () =>
  vi.mocked(apiRequest).mock.calls.filter(([, path]) => path === CANDIDATES).length;
async function drag(from: number, to: number) {
  const fire = (row: HTMLElement, type: string) =>
    row.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
  await act(async () => {
    fire(rows()[from]!, 'dragstart');
    fire(rows()[to]!, 'dragover');
    fire(rows()[to]!, 'drop');
  });
}

describe('Draw teams', () => {
  it('lists everyone ticked in rating order, and says what the draw makes', async () => {
    await openDraw();
    expect(names()).toEqual(SEVEN.map((p) => p.name));
    expect(preview()).toBe('Ticked: 7 → teams of 3: 2. Left out: 1, the last of the order.');
  });

  it('sends the order dragged: the third moved to the top is dealt first', async () => {
    await openDraw();
    await drag(2, 0);
    expect(names().slice(0, 3)).toEqual(['Cleo Roux', 'Anna Martin', 'Yann Petit']);
    await press('Draw', dialog()!);
    expect(sent).toEqual([
      {
        method: 'POST',
        path: `${TEAMS}/draw`,
        body: {
          personIds: ['p-cleo', 'p-anna', 'p-yann', 'p-dan', 'p-eve', 'p-fay', 'p-gil'],
          mode: 'order',
          locale: 'en',
        },
      },
    ]);
  });

  it('"Move down" moves by the keyboard; "At random" is sent as such; the unticked are not sent', async () => {
    await openDraw();
    await press('↓', rows()[0]!);
    expect(names().slice(0, 2)).toEqual(['Yann Petit', 'Anna Martin']);
    await untick('Gil Gris');
    const random = dialog()!.querySelector<HTMLInputElement>('input[value="random"]')!;
    await act(async () => random.click());
    expect(preview()).toBe('Ticked: 6 → teams of 3: 2.');
    await press('Draw', dialog()!);
    expect(sent[0]?.body).toEqual({
      personIds: ['p-yann', 'p-anna', 'p-cleo', 'p-dan', 'p-eve', 'p-fay'],
      mode: 'random',
      locale: 'en',
    });
  });

  it('2 ticked make no team: "Draw" is disabled', async () => {
    await openDraw();
    for (const name of ['Cleo Roux', 'Dan Blanc', 'Eve Noir', 'Fay Vert', 'Gil Gris'])
      await untick(name);
    expect(preview()).toBe('Ticked: 2 → teams of 3: 0. Left out: 2, the last of the order.');
    expect(drawButton().disabled).toBe(true);
  });

  it('a taken draw closes the dialog, reads the list again, and names who stays out', async () => {
    await openDraw();
    const reads = listReads();
    await press('Draw', dialog()!);
    expect(dialog()).toBeNull();
    expect(listReads()).toBe(reads + 1);
    expect(body().textContent).toContain('Teams drawn: 2. Left out: Gil Gris.');
  });

  it('a draw refused once the Pools are drawn: the sentence, and the dialog stays open', async () => {
    await openDraw(DRAW_READS, refused(409, 'CONFLICT', { reason: 'team_draw_drawn' }));
    await press('Draw', dialog()!);
    expect(dialog()?.textContent).toContain(
      'The Pools or the bracket of this tournament are drawn: teams can no longer be drawn.',
    );
  });

  it.each([
    [
      'en',
      'Draw',
      'One of the people ticked was just deleted. The list is up to date: draw again.',
    ],
    [
      'fr',
      'Tirer',
      "Une des personnes cochées vient d'être supprimée. La liste est à jour : relancez le tirage.",
    ],
  ] as const)(
    'a person deleted meanwhile: no team to open again (%s)',
    async (locale, draw, words) => {
      const gone = refused(409, 'CONFLICT', { reason: 'team_member_gone' });
      await openDraw(DRAW_READS, gone, locale);
      await press(draw, dialog()!);
      expect(dialog()?.textContent).toContain(words);
    },
  );

  it('ratings not read: the sentence, in French under French', async () => {
    const reads = { ...DRAW_READS, [CANDIDATES]: { ...LIST, ratingsRead: false } };
    await openDraw(reads, DRAWN, 'fr');
    expect(dialog()?.textContent).toContain(
      "Les classements n'ont pas pu être lus : la liste est dans l'ordre des noms.",
    );
  });

  it("sends the screen's language: the teams are named in it (ruling 1425)", async () => {
    await openDraw(DRAW_READS, DRAWN, 'fr');
    await press('Tirer', dialog()!);
    expect(sent[0]?.body).toMatchObject({ mode: 'order', locale: 'fr' });
  });

  it('another weapon after a move asks first; "Keep my order" keeps it, "Sort again" reads it', async () => {
    await openDraw();
    await drag(2, 0);
    await pickWeapon('Rapier');
    await press('Keep my order', dialog()!);
    expect(names()[0]).toBe('Cleo Roux');
    await pickWeapon('Rapier');
    await press('Sort again', dialog()!);
    await settle();
    expect(names()).toEqual(RAPIER_LIST.people.map((p) => p.name));
  });

  it('a Tournament with no team size: the sentence, and nothing to draw', async () => {
    await openDraw({ ...DRAW_READS, [CANDIDATES]: { ...LIST, size: null } });
    expect(dialog()?.textContent).toContain(
      'This tournament has no team size: set it in the tournament settings first.',
    );
    expect(drawButton().disabled).toBe(true);
  });

  it('another weapon keeps who is unticked; the question takes the focus', async () => {
    await openDraw();
    await untick('Gil Gris');
    await pickWeapon('Rapier');
    await settle();
    expect(names()).toEqual(RAPIER_LIST.people.map((p) => p.name));
    expect(preview()).toBe('Ticked: 6 → teams of 3: 2.');
    await drag(2, 0);
    await pickWeapon('Longsword');
    expect(document.activeElement?.textContent).toBe('Sort again');
  });

  it('a refused draw reads the list again: a Person may have joined a team meanwhile', async () => {
    await openDraw(DRAW_READS, refused(409, 'CONFLICT', { reason: 'team_member_elsewhere' }));
    const reads = candidateReads();
    await press('Draw', dialog()!);
    expect(candidateReads()).toBe(reads + 1);
  });

  it('more than 200 ticked: the sentence, and "Draw" waits', async () => {
    const many = Array.from({ length: 201 }, (_, i) => person(`p-${i}`, `Person ${i}`, null));
    await openDraw({ ...DRAW_READS, [CANDIDATES]: { ...LIST, people: many } });
    expect(dialog()?.textContent).toContain('A draw takes 200 people at most: untick some.');
    expect(drawButton().disabled).toBe(true);
    await untick('Person 200');
    expect(drawButton().disabled).toBe(false);
  });

  it('a draw whose ratings could not be read says so, as a roster save does', async () => {
    const notRead = { ok: true, data: { ...DRAWN_DATA, ratingsNotRead: true } } as Answer;
    await openDraw(DRAW_READS, notRead);
    await press('Draw', dialog()!);
    expect(body().textContent).toContain('HEMA Ratings could not be read.');
  });

  it('"Move up" to the top gives the focus to the row\'s "Move down"', async () => {
    await openDraw();
    await press('↑', rows()[1]!);
    expect(names()[0]).toBe('Yann Petit');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Move Yann Petit down');
  });

  it('is not offered on an archived Event, whose server refuses every write', async () => {
    await open({
      ...DRAW_READS,
      [EVENTS_READ]: [{ id: EVENT_ID, name: 'Open', status: 'archived' }],
    });
    expect([...body().querySelectorAll('button')].map((b) => b.textContent)).not.toContain(
      'Draw teams',
    );
  });
});
