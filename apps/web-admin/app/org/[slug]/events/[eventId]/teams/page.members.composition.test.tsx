import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type { TeamRuleFinding } from '@myclash/types/team-rules';
import { EVENT_ID, type } from '../archived-page.fixtures';
import {
  LYON,
  READS,
  TEAMS,
  body,
  closePage,
  dialog,
  field,
  fill,
  open,
  press,
  refused,
  sent,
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
 * A refused roster save says why and offers "Save and accept" (slice 7a T11; Calls 15, 33, 36).
 * Marc's team Tournament wants 3 Fighters of one Club on the seats. Paris has Xavier and Yann of
 * Paris Escrime; Marc names Zoé, of Lille AMHE, on seat 3.
 */
const PERSONS = `/api/v1/events/${EVENT_ID}/persons`;
const MEMBERS = `${TEAMS}/team-1/members`;
const person = (id: string, givenName: string, familyName: string) => ({
  id,
  eventId: EVENT_ID,
  givenName,
  familyName,
  clubLabel: null,
  globalPersonId: `g-${id}`,
});
const member = (personId: string, name: string, position: number | null) => ({
  personId,
  name,
  position,
  captain: false,
  checked: true,
});
const asRead = ({ personId, position, captain }: ReturnType<typeof member>) => ({
  personId,
  position,
  captain,
});
const PARIS = {
  ...LYON,
  name: 'Paris',
  members: [member('p-xavier', 'Xavier Blanc', 1), member('p-yann', 'Yann Morel', 2)],
};
const PARIS_READS = {
  ...READS,
  [TEAMS]: [PARIS],
  [PERSONS]: [
    person('p-xavier', 'Xavier', 'Blanc'),
    person('p-yann', 'Yann', 'Morel'),
    person('p-zoe', 'Zoé', 'Lefèvre'),
  ],
};
// Lyon has fought its Pool bouts with 4 seats; the size rule is now 3 to 3 (Call 36).
const LYON_FOUGHT = {
  ...LYON,
  size: 4,
  members: [member('p-anna', 'Anna Roche', 1), member('p-ben', 'Ben Faure', 2)],
};

const finding = (over: Partial<TeamRuleFinding>): TeamRuleFinding => ({
  kind: 'club_same',
  status: 'breaks',
  numbers: { best: 2, min: 3 },
  personIds: [],
  reason: null,
  acceptable: true,
  accepted: false,
  ...over,
});
const CLUB = finding({});
const SIZE = (acceptable: boolean) =>
  finding({ kind: 'size', numbers: { size: 4, min: 3, max: 3 }, acceptable });
const composition = (findings?: unknown) =>
  refused(409, 'CONFLICT', {
    reason: 'team_composition',
    ...(findings === undefined ? {} : { findings }),
  });
/** Each write answers the next of `answers`; the last answers every write after it. */
const inTurn = (...answers: Answer[]) => {
  let next = 0;
  return () => answers[Math.min(next++, answers.length - 1)]!;
};

const seatRows = () => [...field('team-seats').querySelectorAll(':scope > li')];
const dialogHas = (label: string) =>
  [...dialog()!.querySelectorAll('button')].some((b) => b.textContent === label);
/** Paris names Zoé on seat 3, takes `name` when one is given, and saves. */
async function nameZoe(name?: string) {
  await press('Edit');
  if (name) await fill('team-name', name);
  await press('Add', seatRows()[2]!);
  await fill('team-person-search', 'zo');
  await press('Zoé Lefèvre', field('team-person-picker'));
  await press('Save', dialog()!);
}
/** Lyon keeps its size and its seats; Marc makes Anna its Captain and saves. */
async function captainAnna() {
  await press('Edit');
  await act(async () => type(field<HTMLSelectElement>('team-captain'), 'p-anna'));
  await press('Save', dialog()!);
}

describe('a roster save refused for a team rule', () => {
  it('says the rule and offers "Save and accept", which sends the same members plus the finding', async () => {
    await open(PARIS_READS, inTurn(composition([CLUB]), taken));
    await nameZoe();
    expect(dialog()?.textContent).toContain(
      'This team breaks a team rule: 2 of one Club on the seats: at least 3.',
    );
    expect(body().textContent).not.toContain('An English reason');
    // The form stays as typed.
    expect(seatRows()[2]!.textContent).toContain('Zoé Lefèvre');
    await press('Save and accept', dialog()!);
    const [first, again] = sent;
    expect(first).toEqual({
      method: 'PUT',
      path: MEMBERS,
      body: {
        size: 3,
        seats: [
          { position: 1, personId: 'p-xavier' },
          { position: 2, personId: 'p-yann' },
          { position: 3, personId: 'p-zoe' },
        ],
        reserves: [],
        captainPersonId: null,
        expected: { size: 3, members: PARIS.members.map(asRead) },
      },
    });
    expect(again).toEqual({
      method: 'PUT',
      path: MEMBERS,
      // The finding as the dialog showed it, not its kind alone (ruling 1080).
      body: {
        ...(first!.body as object),
        accept: [
          { kind: 'club_same', status: 'breaks', numbers: { best: 2, min: 3 }, personIds: [] },
        ],
      },
    });
    // Its name, colour and seed are as loaded: no other write.
    expect(sent).toHaveLength(2);
    expect(dialog()).toBeNull();
  });

  // The finding moved between the dialog and "Save and accept": Marc reads the one of now, and the
  // next acceptance is for that one.
  it('refused again with another finding: shows it, and offers again', async () => {
    const above = (max: number, personIds: string[]) =>
      finding({ kind: 'member_rating', numbers: { max }, personIds });
    const both = ['p-xavier', 'p-zoe'];
    await open(
      PARIS_READS,
      inTurn(composition([above(1600, ['p-zoe'])]), composition([above(1600, both)]), taken),
    );
    await nameZoe();
    await press('Save and accept', dialog()!);
    expect(dialog()?.textContent).toContain('Xavier Blanc, Zoé Lefèvre');
    await press('Save and accept', dialog()!);
    const accepts = sent.map((write) => (write.body as { accept?: unknown[] }).accept);
    const shown = (personIds: string[]) => [
      { kind: 'member_rating', status: 'breaks', numbers: { max: 1600 }, personIds },
    ];
    expect(accepts.slice(0, 3)).toEqual([undefined, shown(['p-zoe']), shown(both)]);
    expect(dialog()).toBeNull();
  });

  it('says it in French', async () => {
    await open(PARIS_READS, composition([CLUB]), 'fr');
    await press('Modifier');
    await act(async () => type(field<HTMLSelectElement>('team-captain'), 'p-xavier'));
    await press('Enregistrer', dialog()!);
    expect(dialog()?.textContent).toContain(
      "Cette équipe enfreint une règle d'équipe : 2 d'un même club sur les places : au moins 3.",
    );
    expect(dialogHas('Enregistrer et accepter')).toBe(true);
  });

  // A body the screen cannot read is never a crash, and never the server's English.
  it.each([
    ['no findings', undefined],
    ['findings that are not a list', 'club_same'],
  ])('%s: the sentence alone, and no "Save and accept"', async (_, findings) => {
    await open(PARIS_READS, composition(findings));
    await nameZoe();
    // A full sentence, never the lead-in with nothing after its colon.
    expect(dialog()?.textContent).toContain('This team breaks a team rule.');
    expect(dialog()?.textContent).not.toContain('This team breaks a team rule:');
    expect(body().textContent).not.toContain('An English reason');
    expect(dialogHas('Save and accept')).toBe(false);
  });

  // Calls 15, 34: an acceptance is only ever sent for the roster whose findings Marc saw.
  it('an edit of the form after the refusal takes "Save and accept" away', async () => {
    await open(PARIS_READS, composition([CLUB]));
    await nameZoe();
    expect(dialogHas('Save and accept')).toBe(true);
    await press('Remove', seatRows()[2]!);
    expect(dialogHas('Save and accept')).toBe(false);
  });

  // A size the team can still change: the organiser changes it, nothing is accepted.
  it('a size finding not acceptable beside a Club one: both lines, no "Save and accept"', async () => {
    await open(PARIS_READS, composition([SIZE(false), CLUB]));
    await nameZoe();
    expect(dialog()?.textContent).toContain('Size 4: from 3 to 3.');
    expect(dialog()?.textContent).toContain('2 of one Club on the seats: at least 3.');
    expect(dialogHas('Save and accept')).toBe(false);
  });

  it('after a Captain change the save sends no accept and is taken', async () => {
    await open(PARIS_READS);
    await press('Edit');
    await act(async () => type(field<HTMLSelectElement>('team-captain'), 'p-yann'));
    await press('Save', dialog()!);
    expect(sent[0]!.body).not.toHaveProperty('accept');
    expect(dialog()).toBeNull();
    expect(body().textContent).toContain('Team saved.');
  });
});

describe('Call 36: Lyon has fought, so its size can be accepted', () => {
  it('its size finding acceptable: the line, and "Save and accept" sends it', async () => {
    await open({ ...READS, [TEAMS]: [LYON_FOUGHT] }, inTurn(composition([SIZE(true)]), taken));
    await captainAnna();
    expect(dialog()?.textContent).toContain('Size 4: from 3 to 3.');
    await press('Save and accept', dialog()!);
    expect(sent.map((write) => write.method)).toEqual(['PUT', 'PUT']);
    expect(sent[1]!.body).toEqual({
      ...(sent[0]!.body as object),
      accept: [
        { kind: 'size', status: 'breaks', numbers: { size: 4, min: 3, max: 3 }, personIds: [] },
      ],
    });
  });

  it('the same refusal with the size not acceptable: the line, and no "Save and accept"', async () => {
    await open({ ...READS, [TEAMS]: [LYON_FOUGHT] }, composition([SIZE(false)]));
    await captainAnna();
    expect(dialog()?.textContent).toContain('Size 4: from 3 to 3.');
    expect(dialogHas('Save and accept')).toBe(false);
  });
});

// A create is judged for its size only, and takes no `accept` (`createTeamSchema` is strict).
describe('a new team refused for its size', () => {
  it.each([false, true])(
    'shows the size line and never "Save and accept" (the finding says acceptable: %s)',
    async (acceptable) => {
      await open(
        PARIS_READS,
        composition([finding({ ...SIZE(acceptable), numbers: { size: 5, min: 3, max: 3 } })]),
      );
      await press('Add a team');
      await fill('team-name', 'Lille');
      await fill('team-size', '5');
      await press('Add', dialog()!);
      expect(sent.map((write) => write.method)).toEqual(['POST']);
      expect(dialog()?.textContent).toContain('Size 5: from 3 to 3.');
      expect(dialogHas('Save and accept')).toBe(false);
    },
  );
});

// Call 33 (and Call 42: no snapshot yet reads the same): the save is taken, the line says why
// the new members have no rating.
describe('HEMA Ratings could not be read at the save', () => {
  const answered = (ratingsNotRead: boolean) =>
    ({ ok: true, data: { ...PARIS, ratingsNotRead } }) as Answer;
  const notice = 'HEMA Ratings could not be read. The new members have no rating taken';

  it('the panel says so, until the next taken save', async () => {
    await open(PARIS_READS, inTurn(answered(true), answered(false)));
    await nameZoe();
    expect(dialog()).toBeNull();
    expect(body().textContent).toContain(`${notice}: press "Refresh ratings" later.`);
    await press('Edit');
    await act(async () => type(field<HTMLSelectElement>('team-captain'), 'p-yann'));
    await press('Save', dialog()!);
    expect(sent.map((write) => write.method)).toEqual(['PUT', 'PUT']);
    expect(body().textContent).not.toContain(notice);
  });

  // The members write is taken, the name write after it is refused: the members are saved, and
  // the line says it. The save sent again writes the name only, and the line stays.
  it('a refused second write still says it, and a name-only save keeps it', async () => {
    const nameTaken = refused(409, 'CONFLICT', { reason: 'team_name_taken' });
    const withZoe = [...PARIS.members, member('p-zoe', 'Zoé Lefèvre', 3)];
    const saved = { ok: true, data: { ...PARIS, members: withZoe, ratingsNotRead: true } };
    await open(PARIS_READS, inTurn(saved as Answer, nameTaken, taken));
    await nameZoe('Paris Steel');
    expect(dialog()).not.toBeNull();
    expect(body().textContent).toContain(notice);
    await press('Save', dialog()!);
    expect(sent.map((write) => write.method)).toEqual(['PUT', 'PATCH', 'PATCH']);
    expect(dialog()).toBeNull();
    expect(body().textContent).toContain(notice);
  });
});
