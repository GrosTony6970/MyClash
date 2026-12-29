// @vitest-environment jsdom
/**
 * The desks and the piste over a server that refuses their list: each says that the list was not read,
 * with a Retry, and never "Everyone has arrived", "(0)" or "No next match". A read that fails after a
 * good one keeps the list.
 */
import { act, createElement, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DeskPage from '../../app/desk/page';
import GearPage from '../../app/gear/page';
import LiceMatchListPage from '../../app/lices/[liceId]/page';
import PhotosPage from '../../app/photos/page';
import { I18nProvider } from '../i18n/I18nProvider';

vi.mock('next/navigation', () => ({
  usePathname: () => '/lices/l-1',
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
}));
vi.mock('./EventBanner', () => ({ EventBanner: () => null }));
// The camera's overlay: here only its way out, which reads the roster again.
vi.mock('./ScanOverlay', () => ({
  ScanOverlay: ({ onClose }: { onClose: () => void }) =>
    createElement('button', { onClick: onClose }, 'Close the scan'),
}));
vi.mock('./SyncBar', () => ({ SyncBar: () => null }));
vi.mock('./OtherTabletBanner', () => ({ OtherTabletBanner: () => null }));
vi.mock('./QuarantineInbox', () => ({ QuarantineInbox: () => null }));
vi.mock('../offline/open-piste', () => ({ useOpenPiste: () => undefined }));
vi.mock('../offline/kept-piste', () => ({
  keepPisteList: async () => undefined,
  keptPisteList: async () => null,
}));
vi.mock('../hooks/useKeepPiste', () => ({ useKeepPiste: () => undefined }));
vi.mock('../hooks/usePisteQueue', () => ({
  usePisteQueue: () => ({ syncEngine: null, syncState: null }),
}));

const LEA = {
  personId: 'p-1',
  givenName: 'Léa',
  familyName: 'Probe',
  clubName: null,
  clubLogoUrl: null,
  photoUrl: null,
  arrived: false,
  arrivedAt: null,
  arrivedToday: false,
  via: null,
  next: null,
};
const none = { entries: [], truncated: false };
const roster = { entries: [LEA], truncated: false };
const gear = { entries: [{ person: LEA, weapons: [] }], truncated: false };
const piste = { liceId: 'l-1', liceName: 'Lice 4', matches: [] };

let answers: Record<string, unknown>;
/** Every GET is refused while true. */
let down: boolean;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  down = true;
  vi.stubGlobal('fetch', async (url: string) => {
    if (down) return new Response(JSON.stringify({ status: 500 }), { status: 500 });
    const path = Object.keys(answers).find((end) => url.includes(end));
    return Response.json(path ? answers[path] : {});
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const landed = () => act(() => new Promise<void>((done) => setTimeout(done, 0)));
async function open(page: ComponentType) {
  await act(async () =>
    root.render(createElement(I18nProvider, { locale: 'en', children: createElement(page) })),
  );
  await landed();
}
const said = () => host.textContent ?? '';
async function press(name: string) {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;
  await act(async () => button.click());
  await landed();
}

describe.each([
  {
    screen: 'the check-in desk',
    page: DeskPage,
    path: 'checkin/roster',
    empty: none,
    full: roster,
    failure: 'The list of people could not be loaded.',
    never: ['Everyone has arrived', 'No one matches', '(0)', 'did not save', 'Loading'],
    shows: ['Léa', 'Not arrived (1)'],
  },
  {
    screen: 'the gear table',
    page: GearPage,
    path: 'gear/roster',
    empty: none,
    full: gear,
    failure: 'The list of people could not be loaded.',
    never: ['No one matches', '(0)', 'did not save', 'Loading'],
    shows: ['Léa', 'To check (1)'],
  },
  {
    screen: 'the list of a piste',
    page: LiceMatchListPage,
    path: 'lices/l-1/matches',
    empty: piste,
    full: piste,
    failure: 'The matches of this piste could not be loaded.',
    never: ['No next match', 'All matches', 'No connection'],
    shows: ['Lice 4', 'No next match'],
  },
])('$screen, whose list was refused', ({ page, path, full, failure, never, shows }) => {
  it('says so in the place of the list, and Retry brings it', async () => {
    answers = { [path]: full };
    await open(page);
    expect(said()).toContain(failure);
    for (const words of never) expect(said()).not.toContain(words);

    down = false;
    await press('Retry');
    expect(said()).not.toContain(failure);
    for (const words of shows) expect(said()).toContain(words);
  });
});

describe('the check-in desk, read again when the scan closes', () => {
  it('keeps its list when that read is refused, and says it', async () => {
    down = false;
    answers = { 'checkin/roster': roster };
    await open(DeskPage);
    await press('Scan QR');
    down = true;
    await press('Close the scan');
    expect(said()).toContain('The list of people could not be loaded.');
    expect(said()).toContain('Léa');
    expect(said()).toContain('Not arrived (1)');
  });

  it('says "everyone has arrived" of a roster it did read', async () => {
    down = false;
    answers = { 'checkin/roster': none };
    await open(DeskPage);
    await press('Not arrived (0)');
    expect(said()).toContain('Everyone has arrived.');
  });
});

describe('the photo queue, whose counts were refused', () => {
  it('counts nothing: no "Waiting (0)"', async () => {
    await open(PhotosPage);
    expect(said()).toContain('Could not load the photos.');
    expect(said()).toContain('Waiting (–)');
    expect(said()).not.toContain('(0)');
  });

  it('never says "no photo is reported" of a tab it could not read', async () => {
    down = false;
    answers = {
      'photos/summary': { waiting: 0, reported: 1, timezone: 'Europe/Paris' },
      'staff/photos?': { photos: [], next: null },
    };
    await open(PhotosPage);
    expect(said()).toContain('No photo is waiting.');
    down = true;
    await press('Reported (1)');
    expect(said()).toContain('Could not load the photos.');
    expect(said()).not.toContain('No photo is');
  });
});
