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

describe('Take out', () => {
  it('Lyon in: the dialog, Disqualified picked, the body the list read, the outcome', async () => {
    await open(READS, answered({ outStatus: 'disqualified', forfeited: 1, broughtBack: 0 }));
    expect(rowLabels()).toEqual(['Edit', 'Take out', 'Delete']);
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
      'Lyon Blades is out of the tournament. Pool Matches forfeited: 1.',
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
    expect(rowLabels()).toEqual(['Edit', 'Bring back', 'Delete']);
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
    expect(rowLabels()).toEqual(['Edit', 'Bring back', 'Delete']);
    await press('Bring back');
    expect(sent).toEqual([
      { method: 'PATCH', path: OUT, body: { outStatus: null, expected: 'withdrawn' } },
    ]);
    expect(body().textContent).toContain('Lyon Blades is back in. Pool Matches given back: 2.');
  });
});

describe('the refusals, in words', () => {
  const conflict = (reason: string) => refused(409, 'CONFLICT', { reason });
  it.each<[string, Answer, string]>([
    [
      'team_withdraw_bout_running',
      conflict('team_withdraw_bout_running'),
      'A Match of this team is running: end it or forfeit it first, then take the team out.',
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
      'The forfeit rules of this tournament cannot be read.',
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
});
