import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import type { CsvImportReport, ImportPreviewResponse } from '@myclash/types';
import { EVENT_ID, openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import CsvImportPage from './page';

/**
 * What the roster import tells the organiser about each row it will not import (O17, ruled
 * 2026-10-14): the row's line in HER file (the header is line 1), and why, in her language.
 * The preview and the last screen both list them. The preview used to print one less than
 * the line, hid the skipped rows, and the last screen only counted.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/persons/import',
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

const PREVIEW: ImportPreviewResponse = {
  summary: { toCreate: 1, toLink: 0, duplicates: 1, invalid: 1 },
  newClubs: [],
  unknownColumns: ['prenom2', 'Arbitre'],
  namesTournaments: false,
  unknownTournaments: [],
  rows: [
    {
      index: 2,
      line: 6,
      givenName: '',
      familyName: '',
      status: 'invalid',
      reason: 'invalid_email',
      value: 'tom@',
      defaultAction: 'create_new',
    },
    {
      index: 0,
      line: 2,
      givenName: 'Léa',
      familyName: 'Martin',
      status: 'duplicate',
      reason: 'already_on_roster',
      defaultAction: 'create_new',
    },
    {
      index: 1,
      line: 4,
      givenName: 'Paul',
      familyName: 'Petit',
      status: 'ok',
      defaultAction: 'create_new',
    },
  ],
};

const REPORT: CsvImportReport = {
  created: 1,
  entered: [],
  notEntered: [],
  duplicates: [{ line: 2, name: 'Léa Martin', reason: 'already_on_roster', existingEmail: null }],
  invalid: [{ line: 6, reason: 'invalid_email', value: 'tom@', raw: 'Tom,Roux,tom@' }],
  withoutProfile: [],
  newClubsForReview: [],
  unmatchableIdentities: [],
};

const BASE = `/api/v1/events/${EVENT_ID}/persons/import`;
let page: OpenedPage;
afterEach(() => page.unmount());

const text = () => document.body.textContent ?? '';
const button = (testId: string) =>
  document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!;

async function previewed(
  locale: 'en' | 'fr' = 'en',
  report = REPORT,
  preview = PREVIEW,
): Promise<void> {
  page = await openEventPage(
    <CsvImportPage />,
    {
      [`/api/v1/events/${EVENT_ID}`]: { id: EVENT_ID, name: 'Open', status: 'published' },
      [`/api/v1/events/${EVENT_ID}/tournaments`]: [
        { id: 't-ls', name: 'Longsword Open', entrant_kind: 'individual' },
        { id: 't-team', name: 'Team Sabre', entrant_kind: 'team' },
      ],
    },
    { [`POST ${BASE}/preview`]: preview, [`POST ${BASE}`]: report },
    { locale },
  );
  const input = document.querySelector<HTMLInputElement>('[data-testid="import-file-input"]')!;
  const file = new File(['given_name,family_name\n'], 'roster.csv', { type: 'text/csv' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  await act(async () => button('import-validate').click());
  await page.settle();
}

/** UX U21: the import enters people in their Tournaments. */
describe('the Tournaments of the people of the file', () => {
  const choice = () =>
    document.querySelector<HTMLSelectElement>('[data-testid="import-tournament"]');
  const sent = () => {
    const call = vi.mocked(apiRequest).mock.calls.find(([, path]) => path === BASE)!;
    return (call[2]!.body as FormData).get('tournamentId');
  };
  const commit = async () => {
    await act(async () => button('import-commit').click());
    await page.settle();
  };

  it('are one choice for the whole file, with no team one, and none until it is made', async () => {
    await previewed();
    expect([...choice()!.options].map((o) => o.textContent)).toEqual([
      'No tournament yet',
      'Longsword Open',
    ]);
    await commit();
    expect(sent()).toBeNull();
  });

  it('are sent with the file, and the last screen says who entered and who did not', async () => {
    await previewed('en', {
      ...REPORT,
      entered: [{ tournamentId: 't-ls', tournament: 'Longsword Open', count: 59 }],
      notEntered: [
        { line: 61, name: 'Zoé Lund', reason: 'tournament_full', value: 'Longsword Open' },
      ],
    });
    choice()!.value = 't-ls';
    await act(async () => choice()!.dispatchEvent(new Event('change', { bubbles: true })));
    await commit();
    expect(sent()).toBe('t-ls');
    expect(text()).toContain('59 entered in Longsword Open');
    expect(text()).toContain('Line 61: Zoé Lund · On the roster, but "Longsword Open" is full.');
    const pools = [...document.querySelectorAll('a')].find(
      (a) => a.textContent === 'Draw the pools',
    );
    // Of the Tournament they entered, not of the one looked at last.
    expect(pools?.getAttribute('href')).toMatch(/\/pools\?.*t-ls/);
  });

  it('are read from the file when it has the column: nothing is asked, unknown names are said', async () => {
    const preview = { ...PREVIEW, namesTournaments: true, unknownTournaments: ['Messer'] };
    await previewed('en', REPORT, preview);
    expect(choice()).toBeNull();
    expect(text()).toContain('no individual tournament named: Messer');
  });

  it('can be entered when everybody is on the roster already', async () => {
    const rows = PREVIEW.rows.filter((row) => row.status !== 'ok');
    await previewed('en', REPORT, { ...PREVIEW, rows });
    expect(button('import-commit').disabled).toBe(true);
    choice()!.value = 't-ls';
    await act(async () => choice()!.dispatchEvent(new Event('change', { bubbles: true })));
    expect(button('import-commit').disabled).toBe(false);
  });
});

describe('the rows the roster import will not take', () => {
  it('shows each row at its line in the file, and lists the skipped ones with why', async () => {
    await previewed();
    expect(text()).toContain('Line 4:');
    expect(text()).not.toContain('Line 3:');
    expect(text()).toContain('Line 2: Léa Martin · Already on the roster.');
    expect(text()).toContain('Line 6: This email is not valid: tom@');
  });

  // O18: a header the import does not read is named, as the file writes it.
  it('names the columns of the file this import does not read', async () => {
    await previewed();
    expect(document.querySelector('[role="note"]')?.textContent).toBe(
      'Columns this import does not read: prenom2, Arbitre',
    );
  });

  it('offers the template of the page language', async () => {
    page = await openEventPage(<CsvImportPage />, {
      [`/api/v1/events/${EVENT_ID}`]: { id: EVENT_ID, name: 'Open', status: 'published' },
    });
    const link = [...document.querySelectorAll('a')].find(
      (a) => a.textContent === 'Download template',
    );
    expect(link?.getAttribute('href')).toBe('/csv-samples/participants-en.csv');
    expect(link?.hasAttribute('download')).toBe(true);
  });

  it('lists each skipped and refused row on the last screen, with no "updated"', async () => {
    await previewed();
    await act(async () => button('import-commit').click());
    await page.settle();
    expect(text()).toContain('1 created · 1 skipped · 1 invalid');
    expect(text()).toContain('Skipped rows');
    expect(text()).toContain('Line 2: Léa Martin · Already on the roster.');
    expect(text()).toContain('Rows not imported');
    expect(text()).toContain('Line 6: This email is not valid: tom@');
    expect(text()).not.toContain('updated');
  });

  // Ruling 1273: a blip of the server saved person 12 without her fighter profile, and the screen
  // said "60 created" and nothing else.
  it.each([
    ['en', 'Line 4: Paul Petit · Saved without a fighter profile.', '2 created'],
    ['fr', 'Ligne 4 : Paul Petit · Enregistrée sans profil de combattant.', '2 créés'],
  ] as const)('names who was saved without a profile, and what to do (%s)', async (...words) => {
    const [locale, line, count] = words;
    const t = createTranslator(getMessages(locale));
    const title = t('organizer.personsImport.doneWithoutProfileTitle');
    await previewed(locale, {
      ...REPORT,
      created: 2,
      withoutProfile: [{ line: 4, name: 'Paul Petit', reason: 'saved_without_profile' }],
    });
    await act(async () => button('import-commit').click());
    await page.settle();
    expect(text()).toContain(count);
    const section = [...document.querySelectorAll('section')].find(
      (s) => s.querySelector('h3')?.textContent === title,
    )!;
    expect(section.textContent).toContain(t('organizer.personsImport.doneWithoutProfileBody'));
    expect(section.querySelector('li')?.textContent).toBe(line);
  });

  it('says nothing of profiles when everyone has one', async () => {
    await previewed();
    await act(async () => button('import-commit').click());
    await page.settle();
    expect(text()).not.toContain('with no fighter profile');
  });

  // The server's answer when the upload reached it with no file: a problem of the whole
  // file, said with no line.
  it('says a problem of the whole file with no line', async () => {
    await previewed();
    vi.mocked(apiRequest).mockResolvedValueOnce({
      ok: true,
      data: {
        ...REPORT,
        created: 0,
        duplicates: [],
        invalid: [{ line: null, reason: 'no_file', raw: '' }],
      },
    } as never);
    await act(async () => button('import-commit').click());
    await page.settle();
    const listed = [...document.querySelectorAll('li')].map((li) => li.textContent?.trim());
    expect(listed).toEqual(['No file was sent.']);
  });
});
