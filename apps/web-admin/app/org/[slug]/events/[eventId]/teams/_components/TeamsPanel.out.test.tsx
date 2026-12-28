import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, EVENTS_READ } from '../../archived-page.fixtures';
import {
  LYON,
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
 * Take out and Bring back on the Teams page (slice 8, D9; Calls 84-86, 93, 94; rulings 1337,
 * 1338, 1341). Lyon Blades is in until a test takes it out. The list is read again after every
 * answer, taken or refused, so the row always shows what is saved.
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

const OUT = `${TEAMS}/team-1/out`;
const LYON_WITHDRAWN = { ...LYON, outStatus: 'withdrawn' };
const answered = (data: Record<string, unknown>) => ({ ok: true, data }) as Answer;
const rowLabels = () =>
  [...body().querySelector('[data-testid="team-row"]')!.querySelectorAll('button')].map(
    (b) => b.textContent,
  );
const rowText = () => body().querySelector('[data-testid="team-row"]')!.textContent;

// Ruling 1879: the name of a team and its Edit button open the same window.
it.each(['Lyon Blades', 'Edit'])('a press on "%s" opens the whole team', async (word) => {
  await open();
  await press(word);
  const fields = [...dialog()!.querySelectorAll<HTMLInputElement>('input')];
  expect(fields.map((field) => field.value)).toContain('Lyon Blades');
});

describe('Take out', () => {
  it('Lyon in: the dialog, Disqualified picked, the body the list read, the outcome', async () => {
    await open(READS, answered({ outStatus: 'disqualified', forfeited: 1, broughtBack: 0 }));
    expect(rowLabels()).toEqual(['Lyon Blades', 'Edit', 'Take out', 'Delete']);
    await press('Take out');
    expect(dialog()?.textContent).toContain('Take Lyon Blades out of the tournament?');
    const reads = listReads();
    const disqualified = dialog()!.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!;
    await act(async () => disqualified.click());
    await press('Take out', dialog()!);

    // `expected` is the status the list read, never the word picked.
    expect(sent).toEqual([
      { method: 'PATCH', path: OUT, body: { outStatus: 'disqualified', expected: null } },
    ]);
    expect(listReads()).toBe(reads + 1);
    expect(dialog()).toBeNull();
    expect(body().textContent).toContain(
      'Lyon Blades is out of the tournament. Pool bouts forfeited: 1.',
    );
  });

  // Review pass 2: the status was written, then the follow failed. The list read again shows the
  // team out; the repair is Bring back, then Take out (Call 84 step 3).
  it('a 5xx after the status write: the save failed, the row shows Withdrawn and Bring back only', async () => {
    let written = false;
    const fault = refused(500, null, null);
    await open({ ...READS, [TEAMS]: () => [written ? LYON_WITHDRAWN : LYON] }, () => {
      written = true;
      return fault;
    });
    await press('Take out');
    await press('Take out', dialog()!);
    expect(body().textContent).toContain('Could not save the team.');
    expect(rowText()).toContain('Withdrawn');
    expect(rowLabels()).toEqual(['Lyon Blades', 'Edit', 'Bring back', 'Delete']);
  });

  it('Cancel sends nothing', async () => {
    await open();
    await press('Take out');
    await press('Cancel', dialog()!);
    expect(sent).toEqual([]);
    expect(dialog()).toBeNull();
  });
});

describe('Bring back', () => {
  it('Lyon withdrawn: the badge, Bring back with no dialog, the body, the outcome', async () => {
    await open(
      { ...READS, [TEAMS]: [LYON_WITHDRAWN] },
      answered({ outStatus: null, forfeited: 0, broughtBack: 2 }),
    );
    expect(rowText()).toContain('Withdrawn');
    expect(rowLabels()).toEqual(['Lyon Blades', 'Edit', 'Bring back', 'Delete']);
    await press('Bring back');
    expect(sent).toEqual([
      { method: 'PATCH', path: OUT, body: { outStatus: null, expected: 'withdrawn' } },
    ]);
    expect(body().textContent).toContain('Lyon Blades is back in. Pool forfeits taken back: 2.');
  });

  // Ruling 1366: the teams still in fill the cap. A team is feminine in French.
  it.each([
    [
      'en',
      'Bring back',
      'This tournament has its maximum number of teams: raise the maximum or take another team out, then bring this team back.',
    ],
    [
      'fr',
      'Réintégrer',
      "Ce tournoi a atteint son nombre maximum d'équipes : augmentez le maximum ou sortez une autre équipe, puis réintégrez celle-ci.",
    ],
  ] as const)(
    'the Tournament full: team_back_full in words (%s)',
    async (locale, label, sentence) => {
      const full = refused(409, 'CONFLICT', { reason: 'team_back_full' });
      await open({ ...READS, [TEAMS]: [LYON_WITHDRAWN] }, full, locale);
      await press(label);
      expect(body().textContent).toContain(sentence);
    },
  );
});

describe('the refusals, in words', () => {
  const conflict = (reason: string) => refused(409, 'CONFLICT', { reason });
  it.each<[string, Answer, string]>([
    [
      'team_withdraw_bout_running',
      conflict('team_withdraw_bout_running'),
      'A bout of this team is running: end it or forfeit it first, then take the team out.',
    ],
    [
      'team_status_changed',
      conflict('team_status_changed'),
      'This team changed meanwhile. The list was read again.',
    ],
    [
      'team_out_switch',
      conflict('team_out_switch'),
      'Bring the team back first, then take it out with the other word.',
    ],
    [
      'team_is_out',
      refused(400, 'team_is_out', null),
      'This team is out of the tournament: bring it back before placing it in a Pool.',
    ],
    [
      'event_results_frozen',
      refused(409, 'event_results_frozen', null),
      'This event is over and its results are frozen. The change was not applied.',
    ],
    [
      'forfeit_rules_invalid',
      refused(409, 'forfeit_rules_invalid', null),
      // The team's own words: no forfeit was recorded on this page (review D9, M1).
      'The forfeit rules of this tournament cannot be read. Fix its penalty ruleset, then press again.',
    ],
  ])('%s', async (_, answer, sentence) => {
    await open(READS, answer);
    const reads = listReads();
    await press('Take out');
    await press('Take out', dialog()!);
    expect(body().textContent).toContain(sentence);
    expect(body().textContent).not.toContain('An English reason');
    // Read again after every answer: a stale list (team_status_changed) is put right.
    expect(listReads()).toBe(reads + 1);
  });

  it('in French', async () => {
    await open(READS, refused(409, 'CONFLICT', { reason: 'team_out_switch' }), 'fr');
    await press('Sortir');
    await press('Sortir', dialog()!);
    expect(body().textContent).toContain(
      "Réintégrez d'abord l'équipe, puis sortez-la avec l'autre mot.",
    );
  });

  // The door reads the forfeit rules on Bring back too (Call 84 step 2b); never "record the
  // forfeit again", which no button of this page does.
  it.each([
    [
      'en',
      'Bring back',
      'The forfeit rules of this tournament cannot be read. Fix its penalty ruleset, then press again.',
    ],
    [
      'fr',
      'Réintégrer',
      'Les règles de forfait de ce tournoi sont illisibles. Corrigez son règlement de pénalités, puis appuyez de nouveau.',
    ],
  ] as const)('forfeit_rules_invalid on Bring back (%s)', async (locale, label, sentence) => {
    const unreadable = refused(409, 'forfeit_rules_invalid', null);
    await open({ ...READS, [TEAMS]: [LYON_WITHDRAWN] }, unreadable, locale);
    await press(label);
    expect(body().textContent).toContain(sentence);
    expect(body().textContent).not.toContain('record the forfeit again');
  });
});

describe('one press at a time', () => {
  const PARIS = { ...LYON, id: 'team-2', name: 'Paris Swords', slug: 'paris-swords', seed: 2 };
  const buttonOf = (row: number, label: string) =>
    [...body().querySelectorAll('[data-testid="team-row"]')[row]!.querySelectorAll('button')].find(
      (b) => b.textContent === label,
    )!;
  /** Every write waits until the test answers it. */
  function waiting() {
    let answer: (a: Answer) => void = () => undefined;
    const pending = new Promise<Answer>((resolve) => (answer = resolve));
    return { reply: () => pending as unknown as Answer, answer };
  }

  it('two clicks on Bring back before the re-render send one write', async () => {
    await open(
      { ...READS, [TEAMS]: [LYON_WITHDRAWN] },
      answered({ outStatus: null, forfeited: 0, broughtBack: 2 }),
    );
    const bringBack = buttonOf(0, 'Bring back');
    await act(async () => {
      bringBack.click();
      bringBack.click();
    });
    await settle();
    expect(sent).toHaveLength(1);
  });

  // Closing review 8-5 M2: a second row's press while one waits must not do nothing silently.
  it("Lyon's Bring back waiting: its button is off and busy, Paris's is off too until it answers", async () => {
    const write = waiting();
    await open({ ...READS, [TEAMS]: [LYON_WITHDRAWN, PARIS] }, write.reply);
    await press('Bring back');
    expect(buttonOf(0, 'Bring back').disabled).toBe(true);
    expect(buttonOf(0, 'Bring back').getAttribute('aria-busy')).toBe('true');
    expect(buttonOf(1, 'Take out').disabled).toBe(true);
    expect(buttonOf(1, 'Take out').getAttribute('aria-busy')).toBeNull();

    await act(async () =>
      write.answer(answered({ outStatus: null, forfeited: 0, broughtBack: 2 })),
    );
    await settle();

    expect(body().textContent).toContain('Lyon Blades is back in. Pool forfeits taken back: 2.');
    expect(buttonOf(0, 'Bring back').disabled).toBe(false);
    expect(buttonOf(1, 'Take out').disabled).toBe(false);
    expect(sent).toEqual([
      { method: 'PATCH', path: OUT, body: { outStatus: null, expected: 'withdrawn' } },
    ]);
  });

  it("an answer closes its own team's dialog only: Paris's stays when Lyon answers", async () => {
    const write = waiting();
    await open({ ...READS, [TEAMS]: [LYON_WITHDRAWN, PARIS] }, write.reply);
    await press('Take out');
    expect(dialog()?.textContent).toContain('Take Paris Swords out of the tournament?');
    // Behind the dialog, Lyon's Bring back is pressed (a click the modal would cover on screen).
    await act(async () => buttonOf(0, 'Bring back').click());
    await act(async () =>
      write.answer(answered({ outStatus: null, forfeited: 0, broughtBack: 2 })),
    );
    await settle();
    expect(dialog()?.textContent).toContain('Take Paris Swords out of the tournament?');
  });
});

describe('the badge and an archived Event', () => {
  it('archived: no Take out nor Bring back, the badge still shows', async () => {
    const archived = [{ id: EVENT_ID, name: 'Open', status: 'archived' }];
    await open({ ...READS, [EVENTS_READ]: archived, [TEAMS]: [LYON_WITHDRAWN] });
    expect(rowText()).toContain('Withdrawn');
    expect(rowLabels()).toEqual([]);
  });

  it('in French, a team out reads « Retirée »', async () => {
    await open({ ...READS, [TEAMS]: [LYON_WITHDRAWN] }, undefined, 'fr');
    expect(rowText()).toContain('Retirée');
    expect(rowLabels()).toContain('Réintégrer');
  });

  it('a team still in shows no badge', async () => {
    await open();
    expect(rowText()).not.toContain('Withdrawn');
    expect(rowText()).not.toContain('Disqualified');
  });

  // Review D10, Important 1: an API older than the page sends no `outStatus`; the row still draws,
  // read as in (closing review 8-5): "Take out", and the press sends `expected: null`.
  it('a team with no outStatus in the answer: its row as in, no badge, no crash', async () => {
    const { outStatus: _none, ...lyonOfAnOlderApi } = LYON;
    await open(
      { ...READS, [TEAMS]: [lyonOfAnOlderApi] },
      answered({ outStatus: 'withdrawn', forfeited: 0, broughtBack: 0 }),
    );
    expect(rowText()).toContain('Lyon Blades');
    expect(body().querySelectorAll('[data-testid="team-row"]')).toHaveLength(1);
    expect(rowText()).not.toContain('organizer.teams.out');
    expect(rowLabels()).toEqual(['Lyon Blades', 'Edit', 'Take out', 'Delete']);
    await press('Take out');
    await press('Take out', dialog()!);
    expect(sent).toEqual([
      { method: 'PATCH', path: OUT, body: { outStatus: 'withdrawn', expected: null } },
    ]);
  });

  it('a word the page does not know draws no badge and reads as in', async () => {
    await open({ ...READS, [TEAMS]: [{ ...LYON, outStatus: 'excluded' }] });
    expect(rowText()).toContain('Lyon Blades');
    expect(rowText()).not.toContain('organizer.teams.out');
    expect(rowText()).not.toContain('excluded');
    expect(rowLabels()).toEqual(['Lyon Blades', 'Edit', 'Take out', 'Delete']);
  });

  // Closing review 8-5 M1: the name and the word stay two words for a screen reader.
  it('the name cell reads "Lyon Blades Withdrawn"; a team still in, its name alone', async () => {
    await open({ ...READS, [TEAMS]: [LYON_WITHDRAWN, { ...LYON, id: 'team-2', name: 'Nice' }] });
    const names = [...body().querySelectorAll('[data-testid="team-row"]')].map(
      (row) => row.querySelectorAll('td')[2]!.textContent,
    );
    expect(names).toEqual(['Lyon Blades Withdrawn', 'Nice']);
  });
});
