import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, type } from '../archived-page.fixtures';
import {
  LYON,
  READS,
  TEAMS,
  closePage,
  dialog,
  field,
  fill,
  open,
  press,
  refused,
  sent,
  settle,
  taken,
  type Answer,
} from './teams-page.fixtures';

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

/**
 * Two organisers on one team (ruling 1080). Marc has Lyon open: Anna on seat 1, Ben on seat 2.
 * Meanwhile Ann renames it "Lyon Lions", makes it a team of 4 and adds Paul in reserve. Marc makes
 * Anna the Captain and saves: refused, `team_changed`, and his dialog takes Ann's team.
 */
const member = (personId: string, name: string, position: number | null, captain = false) => ({
  personId,
  name,
  position,
  captain,
  checked: true,
});
const ANNA = member('p-anna', 'Anna Martin', 1);
const BEN = member('p-ben', 'Ben Durand', 2);
const PAUL = member('p-paul', 'Paul Roux', null);
const LOADED = { ...LYON, members: [ANNA, BEN] };
const ANNS = { ...LYON, name: 'Lyon Lions', size: 4, members: [ANNA, BEN, PAUL] };
const CHANGED = refused(409, 'CONFLICT', { reason: 'team_changed', params: {} });
/** What a member search reads when it opens. */
const PERSONS = `/api/v1/events/${EVENT_ID}/persons`;
/** A roster as the members write's `expected`. */
const asExpected = (team: typeof LOADED | typeof ANNS) => ({
  size: team.size,
  members: team.members.map(({ personId, position, captain }) => ({
    personId,
    position,
    captain,
  })),
});

/**
 * The page with Lyon as Marc loads it, its dialog open; each later read of the list answers `list`
 * (Ann's Lyon, by default). A write takes the next of `answers`; the last answers every one after it.
 */
async function openLyon(
  answers: Answer[],
  list = { ok: true, data: [ANNS] } as Answer,
  locale?: 'fr',
) {
  const next = () => (answers.length > 1 ? answers.shift()! : answers[0]!);
  await open({ ...READS, [TEAMS]: [LOADED], [PERSONS]: [] }, next, locale);
  await press(locale ? 'Modifier' : 'Edit');
  const read = vi.mocked(apiRequest).getMockImplementation()!;
  vi.mocked(apiRequest).mockImplementation(async (base, path, init) =>
    path === TEAMS && !init?.method ? list : read(base, path, init),
  );
}
const captain = (personId: string) =>
  act(async () => type(field<HTMLSelectElement>('team-captain'), personId));
const save = () => press('Save', dialog()!);
const value = (testId: string) => field<HTMLInputElement>(testId).value;

describe('a team another organiser changed while the dialog was open', () => {
  it('says so, and shows the team of now: its name, its size, its members', async () => {
    await openLyon([CHANGED]);
    await captain('p-anna');
    await save();
    // Refused: no name write goes after it.
    expect(sent.map((write) => write.method)).toEqual(['PUT']);
    expect(sent[0]!.body).toMatchObject({ expected: asExpected(LOADED) });
    expect(dialog()?.textContent).toContain(
      'This team changed since you opened it: here it is now. Nothing is saved yet: check the members and save again.',
    );
    expect([value('team-name'), value('team-size')]).toEqual(['Lyon Lions', '4']);
    expect(field('team-reserves').textContent).toContain('Paul Roux');
    // The roster is the one of now: Marc's Captain is to pick again.
    expect(value('team-captain')).toBe('');
  });

  it('the next save of the same dialog is taken, and keeps the name and Paul', async () => {
    await openLyon([CHANGED, taken]);
    await captain('p-anna');
    await save();
    await captain('p-anna');
    await save();
    expect(sent[1]!.body).toEqual({
      size: 4,
      seats: [
        { position: 1, personId: 'p-anna' },
        { position: 2, personId: 'p-ben' },
      ],
      reserves: ['p-paul'],
      captainPersonId: 'p-anna',
      expected: asExpected(ANNS),
    });
    // No write puts the old name back: nothing else changed, so nothing else is sent.
    expect(sent).toHaveLength(2);
    expect(dialog()).toBeNull();
  });

  it('a field Marc changed stays as typed', async () => {
    await openLyon([CHANGED]);
    await captain('p-anna');
    await fill('team-name', 'Lyon Steel');
    await fill('team-seed', '7');
    await save();
    expect([value('team-name'), value('team-seed'), value('team-size')]).toEqual([
      'Lyon Steel',
      '7',
      '4',
    ]);
  });

  // Marc looks for somebody for seat 3, leaves the search open, and saves another change. Meanwhile
  // Ann put Paul there: a pick in that search would name two people on one seat.
  it.each([
    ['a seat', 'Add', 2],
    ['the Reserves', 'Add a reserve', null],
  ])('a search left open on %s is closed', async (_, button, row) => {
    const paulOnThree = { ...LOADED, members: [ANNA, BEN, { ...PAUL, position: 3 }] };
    await openLyon([CHANGED], { ok: true, data: [paulOnThree] } as Answer);
    const seats = () => field('team-seats').querySelectorAll(':scope > li');
    await press(button, row === null ? dialog()! : seats()[row]!);
    expect(field('team-person-picker')).not.toBeNull();
    await captain('p-anna');
    // An edit leaves it open: only the new team closes it.
    expect(field('team-person-picker')).not.toBeNull();
    await save();
    expect(seats()[2]!.textContent).toContain('Paul Roux');
    expect(field('team-person-picker')).toBeNull();
  });

  it('says it in French', async () => {
    await openLyon([CHANGED], undefined, 'fr');
    await captain('p-anna');
    await press('Enregistrer', dialog()!);
    expect(dialog()?.textContent).toContain(
      "Cette équipe a changé depuis que vous l'avez ouverte : la voici maintenant. Rien n'est encore enregistré : vérifiez les membres, puis enregistrez de nouveau.",
    );
  });

  it('when the team cannot be read again: says so, and keeps the team as loaded', async () => {
    await openLyon([CHANGED], refused(503, null, null));
    await captain('p-anna');
    await save();
    expect(dialog()?.textContent).toContain(
      'This team changed since you opened it, and it could not be read again. Nothing is saved. Press Save to try again.',
    );
    expect([value('team-name'), value('team-captain')]).toEqual(['Lyon Blades', 'p-anna']);
    await save();
    expect(sent[1]!.body).toMatchObject({ expected: asExpected(LOADED) });
  });
});

// The members write is taken and answers the team of now, with Ann's new name; the write after it
// is refused. The next save must not put the old name back.
it('after a taken members write and a refused name write, an unchanged field takes the new value', async () => {
  const saved = { ...ANNS, size: 3, members: [{ ...ANNA, captain: true }, BEN] };
  const answer = { ok: true, data: { ...saved, ratingsNotRead: false } } as Answer;
  await openLyon([answer, refused(503, null, null), taken]);
  await captain('p-anna');
  await fill('team-seed', '7');
  await save();
  expect(sent.map((write) => write.method)).toEqual(['PUT', 'PATCH']);
  expect([value('team-name'), value('team-seed')]).toEqual(['Lyon Lions', '7']);
  await save();
  expect(sent.map((write) => write.method)).toEqual(['PUT', 'PATCH', 'PATCH']);
  expect(sent[2]!.body).toEqual({ seed: 7 });
});

// Ann renames Lyon "Lyon Lions" and touches no member, so Marc's save is not stale: it is taken.
it('a Captain change after a rename by another organiser sends no name: the new one stays', async () => {
  await openLyon([taken], { ok: true, data: [{ ...LOADED, name: 'Lyon Lions' }] } as Answer);
  await captain('p-anna');
  await save();
  expect(sent.map((write) => write.method)).toEqual(['PUT']);
  expect(dialog()).toBeNull();
});

it('the fields are closed while a save is on its way, and open again after a refusal', async () => {
  await openLyon([taken]);
  const read = vi.mocked(apiRequest).getMockImplementation()!;
  let answer!: (r: Answer) => void;
  vi.mocked(apiRequest).mockImplementation((base, path, init) =>
    init?.method === 'PUT'
      ? new Promise<Answer>((resolve) => (answer = resolve))
      : read(base, path, init),
  );
  const form = field<HTMLFieldSetElement>('team-form');
  for (const id of ['team-name', 'team-size', 'team-color', 'team-seats', 'team-captain']) {
    expect(form.contains(field(id)), id).toBe(true);
  }
  expect(form.disabled).toBe(false);
  await captain('p-anna');
  await save();
  expect(form.disabled).toBe(true);
  await act(async () => answer(CHANGED));
  await settle();
  expect(form.disabled).toBe(false);
});
