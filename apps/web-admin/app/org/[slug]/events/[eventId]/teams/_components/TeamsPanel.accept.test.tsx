import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID } from '../../archived-page.fixtures';
import {
  CAP,
  LYON_OVER,
  OVER_CAP,
  TEAMS,
  body,
  closePage,
  conflict,
  hasButton,
  judged,
  listReads,
  member,
  open,
  press,
  reads,
  refused,
  rowOf,
  sent,
  type Answer,
} from '../teams-page.fixtures';

/**
 * Marc's team Tournament, Team Longsword, caps the total rating at 4500 (an unrated Fighter counts
 * 1200), and Lyon is over the cap (`TeamsPanel.composition.test.tsx` holds the verdicts).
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

const GONE_ID = '3f2a9c1e-0b7d-4e55-9a10-5c2b8e7d4f61';

/** "Accept as it is" on a row (slice 7a T11; Calls 15, 34, 36). */
describe('"Accept as it is" on Lyon’s row', () => {
  const ACCEPT = `${TEAMS}/team-1/accept`;
  /** Lyon's row as it is drawn: the roster the press accepts. */
  const ROSTER = {
    size: 3,
    members: ['p-anna', 'p-ben', 'p-chloe'].map((personId, index) => ({
      personId,
      position: index + 1,
      captain: false,
    })),
  };

  it('sends the findings of the rules it breaks as shown, then reads the list again: "Accepted"', async () => {
    let accepted = false;
    const lyon = () => ({
      ...LYON_OVER,
      composition: accepted
        ? judged('accepted', [{ ...OVER_CAP, accepted: true }])
        : LYON_OVER.composition,
    });
    const answer = () => {
      accepted = true;
      return { ok: true, data: lyon() } as Answer;
    };
    await open(
      reads([CAP], 'Longsword', () => [lyon()]),
      answer,
    );
    const before = listReads();
    const { kind, status, numbers, personIds } = OVER_CAP;
    await press('Accept as it is', rowOf('Lyon'));
    expect(sent).toEqual([
      {
        method: 'POST',
        path: ACCEPT,
        body: { findings: [{ kind, status, numbers, personIds }], expected: ROSTER },
      },
    ]);
    expect(listReads()).toBe(before + 1);
    expect(rowOf('Lyon').textContent).toContain('Accepted by the organiser');
    expect(hasButton('Accept as it is')).toBe(false);
  });

  // A refused acceptance in the reader's words, never the server's English.
  it.each([
    // The team fought no bout yet: its size changes with its row's "Edit" (Call 36).
    ['team_rule_not_acceptable', 'This team has not fought yet: change its size with "Edit".'],
    // The roster or the rules changed in another tab: the rule holds now.
    ['team_rule_holds', 'This rule holds now: there is nothing to accept.'],
    ['team_finding_changed', 'This rule no longer says what you saw. The list was read again'],
    // Another organiser saved the team since the row was read: no pick was lost, as a save's are.
    [
      'team_changed',
      'Lyon Blades changed since this list was read: here it is now. Nothing was accepted.',
    ],
    // The rules broken in another tab: said as such, not as "the rule holds".
    [
      'team_rules_unreadable',
      'The stored team rules cannot be read. Save new ones to replace them.',
    ],
  ])('a 409 %s says "%s"', async (reason, sentence) => {
    await open(reads([CAP], 'Longsword', [LYON_OVER]), conflict(reason));
    await press('Accept as it is', rowOf('Lyon'));
    expect(body().textContent).toContain(sentence);
    expect(body().textContent).not.toContain('An English reason the screen must not show.');
    if (reason !== 'team_rule_holds') {
      expect(body().textContent).not.toContain('This rule holds now');
    }
  });

  // The team, or its Tournament, deleted in another tab: any 404 is said by its status.
  it('a 404 says the team was deleted, never the server’s line with the id', async () => {
    const gone = { ...refused(404, null, null), detail: `Tournament ${GONE_ID} not found` };
    await open(reads([CAP], 'Longsword', [LYON_OVER]), gone as Answer);
    await press('Accept as it is', rowOf('Lyon'));
    expect(body().textContent).toContain('This team was deleted meanwhile: reload the page.');
    expect(body().textContent).not.toContain(GONE_ID);
  });

  it('a team changed since, read in French, and the list is read again', async () => {
    await open(reads([CAP], 'Longsword', [LYON_OVER]), conflict('team_changed'), 'fr');
    const before = listReads();
    await press('Accepter telle quelle', rowOf('Lyon'));
    expect(body().textContent).toContain(
      "Lyon Blades a changé depuis la lecture de cette liste : voici sa composition actuelle. Rien n'a été accepté.",
    );
    expect(listReads()).toBe(before + 1);
  });

  // Paul came in reserve since Marc's list was read. The second press is for the team he now sees.
  it('a team changed since: the second press sends the team of now, and is accepted', async () => {
    const paul = member('p-paul', 'Paul', null);
    const now = { ...LYON_OVER, members: [...LYON_OVER.members, paul] };
    let lyon: unknown = LYON_OVER;
    const answers = [
      () => {
        lyon = now;
        return conflict('team_changed');
      },
      () => {
        lyon = { ...now, composition: judged('accepted', [{ ...OVER_CAP, accepted: true }]) };
        return { ok: true, data: lyon } as Answer;
      },
    ];
    await open(
      reads([CAP], 'Longsword', () => [lyon]),
      () => answers.shift()!(),
    );
    await press('Accept as it is', rowOf('Lyon'));
    expect(body().textContent).toContain('Nothing was accepted.');
    await press('Accept as it is', rowOf('Lyon'));
    const reserve = { personId: 'p-paul', position: null, captain: false };
    expect(sent.map((write) => (write.body as { expected: unknown }).expected)).toEqual([
      ROSTER,
      { ...ROSTER, members: [...ROSTER.members, reserve] },
    ]);
    expect(rowOf('Lyon').textContent).toContain('Accepted by the organiser');
    expect(body().textContent).not.toContain('Nothing was accepted.');
  });

  // The French names the button the row shows, « Modifier ».
  it('a size not acceptable yet, read in French', async () => {
    await open(reads([CAP], 'Longsword', [LYON_OVER]), conflict('team_rule_not_acceptable'), 'fr');
    await press('Accepter telle quelle', rowOf('Lyon'));
    expect(body().textContent).toContain(
      "Cette équipe n'a pas encore combattu : changez sa taille avec « Modifier ».",
    );
    expect(hasButton('Modifier')).toBe(true);
  });

  it('is not offered on an archived Event', async () => {
    await open({
      ...reads([CAP], 'Longsword', [LYON_OVER]),
      [`/api/v1/events/${EVENT_ID}`]: { id: EVENT_ID, name: 'Open 2026', status: 'archived' },
    });
    expect(rowOf('Lyon').textContent).toContain('Breaks a rule');
    expect(hasButton('Accept as it is')).toBe(false);
  });
});
