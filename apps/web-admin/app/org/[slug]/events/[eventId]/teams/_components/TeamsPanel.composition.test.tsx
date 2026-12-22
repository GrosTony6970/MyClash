import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type { TeamComposition, TeamRuleFinding } from '@myclash/types/team-rules';
import { EVENT_ID } from '../../archived-page.fixtures';
import {
  LYON,
  READS,
  TEAMS,
  body,
  closePage,
  listReads,
  open,
  press,
  refused,
  sent,
  settle,
  type Answer,
} from '../teams-page.fixtures';

/**
 * The Teams screen judges each team (slice 7a T10; Calls 7, 8, 17, 34, 38, 42). Marc's team
 * Tournament, Team Longsword, caps the total rating at 4500 (an unrated Fighter counts 1200). Lyon
 * is over the cap; Nantes has an empty seat its Club can still fill; Paris named Paul, whose rating
 * was never taken.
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

const LIST = `/api/v1/events/${EVENT_ID}/tournaments`;
const REFRESH = '/api/v1/tournaments/tt-1/teams/refresh-ratings';
const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1200 };
const CLUB_TEAM = { kind: 'club_same', min: 3 };

const finding = (over: Partial<TeamRuleFinding>): TeamRuleFinding => ({
  kind: 'team_rating_total',
  status: 'breaks',
  numbers: {},
  personIds: [],
  reason: null,
  acceptable: true,
  accepted: false,
  ...over,
});
const judged = (verdict: TeamComposition['verdict'], findings: TeamRuleFinding[]) => ({
  verdict,
  findings,
  rulesUnreadable: false,
});
const member = (personId: string, name: string, position: number | null) => ({
  personId,
  name,
  position,
  captain: false,
  checked: true,
});

const OVER_CAP = finding({ numbers: { total: 4620, max: 4500, count: 3 } });
const LYON_OVER = {
  ...LYON,
  members: [member('p-anna', 'Anna', 1), member('p-ben', 'Ben', 2), member('p-chloe', 'Chloé', 3)],
  composition: judged('breaks', [OVER_CAP]),
};
const NANTES_OPEN = {
  ...LYON,
  id: 'team-3',
  name: 'Nantes',
  slug: 'nantes',
  members: [member('p-emma', 'Emma', 1), member('p-farid', 'Farid', 2)],
  composition: judged('incomplete', [
    finding({ kind: 'club_same', status: 'incomplete', numbers: { best: 2, min: 3 } }),
  ]),
};
const PARIS_PAUL = {
  ...LYON,
  id: 'team-2',
  name: 'Paris',
  slug: 'paris',
  members: [member('p-xavier', 'Xavier', 1), member('p-paul', 'Paul', 2)],
  composition: judged('missing', [
    finding({
      status: 'missing',
      numbers: { total: 2900, max: 4500, count: 3 },
      personIds: ['p-paul'],
      reason: 'rating_not_taken',
    }),
  ]),
};

/** The team Tournament with `rules` and `weapon`, and `teams` (a list, or a read per call). */
function reads(rules: unknown[], weapon: string | null, teams: unknown) {
  const tournament = READS[LIST][1]!;
  return {
    ...READS,
    [LIST]: [{ ...tournament, weapon, team_rules: rules }],
    [TEAMS]: teams,
  };
}

const rowOf = (name: string) =>
  [...body().querySelectorAll<HTMLElement>('[data-testid="team-row"]')].find((row) =>
    row.textContent?.includes(name),
  )!;
const headers = () => [...body().querySelectorAll('th')].map((th) => th.textContent);
const hasButton = (label: string) =>
  [...body().querySelectorAll('button')].some((b) => b.textContent === label);
const refreshes = () => sent.filter((write) => write.path === REFRESH);
const conflict = (reason: string) => refused(409, 'CONFLICT', { reason });
const GONE_ID = '3f2a9c1e-0b7d-4e55-9a10-5c2b8e7d4f61';

describe('each team’s verdict on the Teams screen', () => {
  it('Lyon over the cap: "Breaks a rule", and the cap’s line with its numbers', async () => {
    await open(reads([CAP], 'Longsword', [LYON_OVER, NANTES_OPEN]));
    expect(headers()).toContain('Team rules');
    expect(rowOf('Lyon').textContent).toContain('Breaks a rule');
    expect(rowOf('Lyon').textContent).toContain(
      'Total rating 4620 of the 3 best: at most 4500. (ratings when named)',
    );
  });

  it('Nantes with an empty seat its Club can still fill: "Not complete"', async () => {
    await open(reads([CLUB_TEAM], 'Longsword', [NANTES_OPEN]));
    expect(rowOf('Nantes').textContent).toContain('Not complete');
    expect(rowOf('Nantes').textContent).toContain('2 of one Club on the seats: at least 3.');
  });

  it('missing data names Paul from the team’s own members, never by id', async () => {
    await open(reads([CAP], 'Longsword', [PARIS_PAUL]));
    expect(rowOf('Paris').textContent).toContain('Missing data');
    expect(rowOf('Paris').textContent).toContain('Paul: no rating taken. Refresh the ratings.');
    expect(body().textContent).not.toContain('p-paul');
  });

  // Call 10: an archive restored raw. A fact of the Tournament: one line, each row "Missing data".
  it('stored rules that cannot be read: said once above the table, not on each row', async () => {
    const unread = { verdict: 'missing', findings: [], rulesUnreadable: true };
    const teams = [
      { ...LYON_OVER, composition: unread },
      { ...NANTES_OPEN, composition: unread },
    ];
    await open(reads([CAP], 'Longsword', teams));
    expect(rowOf('Lyon').textContent).toContain('Missing data');
    expect(rowOf('Nantes').textContent).toContain('Missing data');
    const said = body().textContent!.split('The stored team rules cannot be read.').length - 1;
    expect(said).toBe(1);
    expect(rowOf('Lyon').textContent).not.toContain('The stored team rules cannot be read.');
  });

  // Call 17: a Tournament with no rule looks as today.
  it('a Tournament with no rule: no column, no chip', async () => {
    await open(reads([], 'Longsword', [LYON]));
    expect(body().textContent).toContain('Lyon Blades');
    expect(headers()).not.toContain('Team rules');
    expect(body().textContent).not.toContain('Meets the rules');
  });
});

describe('"Refresh ratings" (Call 7)', () => {
  it('is not offered with no rating rule', async () => {
    await open(reads([CLUB_TEAM], 'Longsword', [NANTES_OPEN]));
    expect(hasButton('Add a team')).toBe(true);
    expect(hasButton('Refresh ratings')).toBe(false);
  });

  // The weapon removed on the Tournament tab after the cap was saved (Call 4): the route would refuse.
  it('is not offered with a cap rule and no weapon', async () => {
    await open(reads([CAP], null, [LYON_OVER]));
    expect(hasButton('Refresh ratings')).toBe(false);
  });

  it('reads the ratings again, says how many and which accepted teams moved, and reads the list again', async () => {
    const answered = { ok: true, data: { members: 7, acceptedMoved: ['Paris'] } } as Answer;
    await open(reads([CAP], 'Longsword', [LYON_OVER]), answered);
    const before = listReads();
    await press('Refresh ratings');
    expect(refreshes()).toEqual([{ method: 'POST', path: REFRESH, body: undefined }]);
    expect(body().textContent).toContain(
      '7 rating(s) read again. Accepted teams whose numbers moved: Paris.',
    );
    expect(listReads()).toBe(before + 1);
  });

  // Call 34: Nantes was accepted while Farid had no rating; the refresh puts it over the cap.
  it('after a refresh the list read again shows Nantes "Breaks a rule": the acceptance is gone', async () => {
    let refreshed = false;
    const nantes = () => ({
      ...NANTES_OPEN,
      composition: refreshed
        ? judged('breaks', [OVER_CAP])
        : judged('accepted', [
            finding({ status: 'missing', reason: 'rating_not_taken', accepted: true }),
          ]),
    });
    const answer = () => {
      refreshed = true;
      return { ok: true, data: { members: 2, acceptedMoved: [] } } as Answer;
    };
    await open(
      reads([CAP], 'Longsword', () => [nantes()]),
      answer,
    );
    expect(rowOf('Nantes').textContent).toContain('Accepted by the organiser');
    expect(rowOf('Nantes').textContent).not.toContain('Accept as it is');
    await press('Refresh ratings');
    expect(rowOf('Nantes').textContent).toContain('Breaks a rule');
    expect(rowOf('Nantes').textContent).toContain('Accept as it is');
    expect(body().textContent).toContain('2 rating(s) read again.');
    expect(body().textContent).not.toContain('Accepted teams whose numbers moved');
  });

  it('one press at a time: a second press while the first is out sends nothing', async () => {
    let answer!: (r: Answer) => void;
    const pending = () => new Promise<Answer>((resolve) => (answer = resolve));
    await open(reads([CAP], 'Longsword', [LYON_OVER]), pending as unknown as () => Answer);
    await press('Refresh ratings');
    await press('Refresh ratings');
    expect(refreshes()).toHaveLength(1);
    await act(async () => answer({ ok: true, data: { members: 3, acceptedMoved: [] } } as Answer));
    await settle();
    expect(body().textContent).toContain('3 rating(s) read again.');
  });

  // A 5xx carries no reason of its own: the screen says the refresh failed, in its words.
  it('a server failure says "Could not refresh the ratings."', async () => {
    await open(reads([CAP], 'Longsword', [LYON_OVER]), refused(500, null, null));
    await press('Refresh ratings');
    expect(body().textContent).toContain('Could not refresh the ratings.');
    expect(body().textContent).not.toContain('An English reason the screen must not show.');
  });

  it('is not offered on an archived Event', async () => {
    await open({
      ...reads([CAP], 'Longsword', [LYON_OVER]),
      [`/api/v1/events/${EVENT_ID}`]: { id: EVENT_ID, name: 'Open 2026', status: 'archived' },
    });
    expect(hasButton('Refresh ratings')).toBe(false);
  });
});

describe('a refused refresh, in the reader’s words, never the server’s English', () => {
  it('the Pools are drawn: the ratings stay as they were', async () => {
    await open(reads([CAP], 'Longsword', [LYON_OVER]), conflict('ratings_frozen_by_draw'));
    await press('Refresh ratings');
    expect(body().textContent).toContain(
      'The Pools or the bracket are drawn: the ratings stay as they were.',
    );
    expect(body().textContent).not.toContain('An English reason the screen must not show.');
  });

  // The weapon cleared in another tab: the button still shows here, the route refuses.
  it('no rating rule or no weapon, read in French', async () => {
    await open(reads([CAP], 'Longsword', [LYON_OVER]), conflict('team_rule_no_rating'), 'fr');
    await press('Relire les notes');
    expect(body().textContent).toContain(
      "Ce tournoi n'a pas de règle de note ou pas d'arme : il n'y a aucune note à lire.",
    );
    expect(body().textContent).not.toContain('An English reason the screen must not show.');
  });

  // Call 42: no HEMA Ratings snapshot on this server yet.
  it('HEMA Ratings not read yet on this server, read in French', async () => {
    await open(reads([CAP], 'Longsword', [LYON_OVER]), conflict('hema_ratings_not_synced'), 'fr');
    await press('Relire les notes');
    expect(body().textContent).toContain(
      "HEMA Ratings n'a pas encore été lu sur ce serveur. Réessayez après la mise à jour de la nuit.",
    );
    expect(body().textContent).not.toContain('An English reason the screen must not show.');
  });

  // The Tournament deleted in another tab: the editor check's 404 names its id in English.
  it('a 404 says the tournament was deleted, never the server’s line with the id', async () => {
    const gone = { ...refused(404, null, null), detail: `Tournament ${GONE_ID} not found` };
    await open(reads([CAP], 'Longsword', [LYON_OVER]), gone as Answer);
    await press('Refresh ratings');
    expect(body().textContent).toContain('This tournament was deleted meanwhile: reload the page.');
    expect(body().textContent).not.toContain(GONE_ID);
  });

  // The route's own 404 (the Tournament gone between the check and the read), read in French.
  it('the route’s worded 404, read in French', async () => {
    const gone = { ...refused(404, 'tournament_not_found', null), detail: 'Gone.' };
    await open(reads([CAP], 'Longsword', [LYON_OVER]), gone as Answer, 'fr');
    await press('Relire les notes');
    expect(body().textContent).toContain(
      'Ce tournoi a été supprimé entre-temps : rechargez la page.',
    );
    expect(body().textContent).not.toContain('Gone.');
  });

  // The rules broken in another tab (an archive restored raw): never "no rule".
  it('stored rules that cannot be read', async () => {
    await open(reads([CAP], 'Longsword', [LYON_OVER]), conflict('team_rules_unreadable'));
    await press('Refresh ratings');
    expect(body().textContent).toContain(
      'The stored team rules cannot be read. Save new ones to replace them.',
    );
    expect(body().textContent).not.toContain('An English reason the screen must not show.');
  });
});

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
      'This team changed since you opened it: here it is now. Nothing was accepted.',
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
      "Cette équipe a changé depuis que vous l'avez ouverte : la voici maintenant. Rien n'a été accepté.",
    );
    expect(listReads()).toBe(before + 1);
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
