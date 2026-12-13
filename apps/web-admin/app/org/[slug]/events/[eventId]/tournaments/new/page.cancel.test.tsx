import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Link from 'next/link';
import * as ApiClient from '@myclash/api-client';
import {
  type FAILED_READ,
  openEventPage,
  refused,
  type,
  type OpenedPage,
} from '../../archived-page.fixtures';
import { TOURNAMENT_READS, TOURNAMENT_ROW } from '../[tournamentId]/settings/page.fixtures';
import { control } from '../[tournamentId]/settings/page.rules.fixtures';
import NewTournamentPage from './page';

/**
 * The ways out of the wizard (wizard plan, decision 7; D19). "Cancel" used to leave a draft in the
 * list without a word. It asks now: delete the draft, keep it for later, or stay. A step's unsaved
 * edits are asked for by every other way out too: a step back, a link.
 */
const NAVIGATION = vi.hoisted(() => ({ search: new URLSearchParams(), left: [] as string[] }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: (to: string) => NAVIGATION.left.push(to) }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
  useSearchParams: () => NAVIGATION.search,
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

const TOURNAMENT = '/api/v1/tournaments/t-1';
const DELETE = `DELETE ${TOURNAMENT}`;
const LIST = '/org/org/events/ev1/tournaments';
/** A link of the menu, beside the wizard. */
const ROSTER = '/org/org/events/ev1/persons';

let page: OpenedPage;
afterEach(() => page.unmount());

async function openWizard(
  search: string,
  { row = {}, deleted = {} }: { row?: object | typeof FAILED_READ; deleted?: unknown } = {},
) {
  NAVIGATION.search = new URLSearchParams(search);
  NAVIGATION.left = [];
  page = await openEventPage(
    <>
      <Link href={ROSTER}>{ROSTER}</Link>
      <NewTournamentPage />
    </>,
    { ...TOURNAMENT_READS, [TOURNAMENT]: { ...TOURNAMENT_ROW, ...row } },
    { [DELETE]: deleted, [`PATCH ${TOURNAMENT}`]: {} },
  );
}
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const answers = () => [...(dialog()?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
async function tap(label: string, within: ParentNode = document.body) {
  const found = [...within.querySelectorAll('button')].find((b) => b.textContent === label);
  expect(found, `no "${label}" button`).toBeDefined();
  await act(async () => found!.click());
  await page.settle();
}
const answer = (label: string) => tap(label, dialog()!);
const UNSAVED = 'The changes you made on this step are not saved.';

describe('"Cancel" of the wizard', () => {
  it('before the draft exists leaves at once: nothing is stored', async () => {
    await openWizard('');
    await tap('Cancel');
    expect(dialog()).toBeNull();
    expect(NAVIGATION.left).toEqual([LIST]);
    expect(page.writes()).toEqual([]);
  });

  it('"Delete this draft" deletes it, then leaves', async () => {
    await openWizard('id=t-1&step=3');
    await tap('Cancel');
    expect(dialog()?.textContent).toContain('This tournament is saved as a draft.');
    expect(dialog()?.textContent).toContain('Deleting it cannot be undone.');
    await answer('Delete this draft');
    expect(page.writes()).toEqual([DELETE]);
    expect(NAVIGATION.left).toEqual([LIST]);
  });

  it('"Keep it for later" leaves, and deletes nothing', async () => {
    await openWizard('id=t-1&step=2');
    await tap('Cancel');
    await answer('Keep it for later');
    expect(page.writes()).toEqual([]);
    expect(NAVIGATION.left).toEqual([LIST]);
  });

  it('"Stay" keeps the step and its edit', async () => {
    await openWizard('id=t-1&step=3');
    await act(async () => type(control('Point cap'), '9'));
    await tap('Cancel');
    await answer('Stay');
    expect(dialog()).toBeNull();
    expect(control('Point cap').value).toBe('9');
    expect(NAVIGATION.left).toEqual([]);
  });

  it.each([
    [1, 'Name', 'Sabre'],
    [2, 'Bracket venue', 'v-2'],
    [3, 'Point cap', '9'],
  ])(
    'says that the edits of step %i are lost, and only when there are some',
    async (n, field, v) => {
      await openWizard(`id=t-1&step=${n}`);
      await tap('Cancel');
      expect(dialog()?.textContent).not.toContain(UNSAVED);
      await answer('Stay');
      await act(async () => type(control(field), v));
      await tap('Cancel');
      expect(dialog()?.textContent).toContain(UNSAVED);
    },
  );

  it.each([
    ['published meanwhile', { status: 'published' }],
    ['of a reader who may not edit it', { viewer_may_edit: false }],
    ['whose answer does not say who may edit it', { viewer_may_edit: undefined }],
  ])('offers no delete of a Tournament %s', async (_, row) => {
    await openWizard('id=t-1&step=2', { row });
    await tap('Cancel');
    expect(answers()).toEqual(['Stay', 'Keep it for later']);
    expect(dialog()?.textContent).not.toContain('Deleting it');
  });

  it('an id that is a path opens a new Tournament: no link deletes something else', async () => {
    await openWizard('id=../events/ev-2&step=2');
    expect(document.body.querySelector('[aria-current="step"]')?.textContent).toBe('1/3Tournament');
    await tap('Cancel');
    expect(dialog()).toBeNull();
    const asked = vi.mocked(ApiClient.apiRequest).mock.calls.map(([, path]) => path);
    expect(asked.filter((path) => path.includes('..'))).toEqual([]);
  });

  it('a refused delete says why and stays on the question', async () => {
    await openWizard('id=t-1&step=2', {
      deleted: refused({
        ok: false,
        kind: 'http',
        status: 403,
        detail: 'This tournament has scored matches. Submit a deletion request.',
        code: null,
        details: null,
        validationErrors: null,
      } as never),
    });
    await tap('Cancel');
    await answer('Delete this draft');
    expect(document.body.textContent).toContain('This tournament has scored matches.');
    expect(answers()).toContain('Keep it for later');
    expect(NAVIGATION.left).toEqual([]);
  });
});

describe('the other ways out of a step with unsaved edits', () => {
  it('Back asks first: Stay keeps the edit, Leave opens the step before', async () => {
    await openWizard('id=t-1&step=3');
    await act(async () => type(control('Point cap'), '9'));
    await tap('Back');
    expect(dialog()?.textContent).toContain('Leave without saving?');
    await answer('Stay');
    expect(control('Point cap').value).toBe('9');
    await tap('Back');
    await answer('Leave');
    expect(document.body.querySelector('[aria-current="step"]')?.textContent).toBe('2/3Format');
  });

  it('a link asks first', async () => {
    await openWizard('id=t-1&step=3');
    await act(async () => type(control('Point cap'), '9'));
    await act(async () => document.body.querySelector<HTMLElement>('a[href$="/persons"]')!.click());
    await page.settle();
    expect(dialog()?.textContent).toContain('Leave without saving?');
    expect(NAVIGATION.left).toEqual([]);
  });

  it('an edit put back asks nothing', async () => {
    await openWizard('id=t-1&step=2');
    await act(async () => type(control('Bracket venue'), 'v-2'));
    await act(async () => type(control('Bracket venue'), 'v-1'));
    await tap('Back');
    expect(dialog()).toBeNull();
    expect(document.body.querySelector('[aria-current="step"]')?.textContent).toBe('1/3Tournament');
  });
});
