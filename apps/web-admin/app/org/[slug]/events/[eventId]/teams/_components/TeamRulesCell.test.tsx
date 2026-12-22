import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { statusPillTone, type StatusSemantic } from '@myclash/ui';
import type { TeamComposition, TeamRuleFinding } from '@myclash/types/team-rules';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { LYON } from '../teams-page.fixtures';
import { TeamRulesCell, type AcceptFindings } from './TeamRulesCell';

/**
 * Call 38: the five verdicts on five of `StatusBadge`'s seven tones, `packages/ui` untouched.
 * Never `live` (it pulses a dot) and never `archived` (it reads as gone).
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

let page: OpenedPage;
afterEach(() => page.unmount());

const TONES: Array<[TeamComposition['verdict'], StatusSemantic, string]> = [
  ['breaks', 'danger', 'Breaks a rule'],
  ['missing', 'paused', 'Missing data'],
  ['incomplete', 'pending', 'Not complete'],
  ['meets', 'done', 'Meets the rules'],
  ['accepted', 'ready', 'Accepted by the organiser'],
];

async function cellOf(
  composition: TeamComposition,
  onAccept?: AcceptFindings,
  locale: 'en' | 'fr' = 'en',
) {
  page = await openEventPage(
    <TeamRulesCell team={{ ...LYON, composition }} onAccept={onAccept} />,
    {},
    {},
    { locale },
  );
}
const chip = (word: string) =>
  [...document.body.querySelectorAll('span')].find((span) => span.textContent === word);

describe('the chip of each verdict', () => {
  it.each(TONES)('%s: the %s tone, "%s", and no pulsing dot', async (verdict, semantic, word) => {
    await cellOf({ verdict, findings: [], rulesUnreadable: false });
    expect(chip(word)?.className).toContain(statusPillTone(semantic, 'light').className);
    expect(document.body.querySelector('[class*="animate-pulse"]')).toBeNull();
  });

  // Call 10: an archive restored raw. Never "no rule": the chip. Why is a fact of the Tournament,
  // said once above the table (TeamsPanel), not on each row.
  it('stored rules that cannot be read: "Missing data", and no sentence on the row', async () => {
    await cellOf({ verdict: 'missing', findings: [], rulesUnreadable: true });
    expect(chip('Missing data')).toBeDefined();
    expect(document.body.textContent).not.toContain('The stored team rules cannot be read.');
  });

  // Both rating rules held and no weapon: the judge sends one `no_weapon` finding per rule.
  it('two findings in the same words make one line', async () => {
    const noWeapon = (kind: TeamRuleFinding['kind']): TeamRuleFinding => ({
      kind,
      status: 'missing',
      numbers: {},
      personIds: [],
      reason: 'no_weapon',
      acceptable: true,
      accepted: false,
    });
    await cellOf({
      verdict: 'missing',
      findings: [noWeapon('member_rating'), noWeapon('team_rating_total')],
      rulesUnreadable: false,
    });
    const lines = [...document.body.querySelectorAll('p')].map((p) => p.textContent);
    expect(lines).toEqual(['The tournament has no weapon: no rating can be read.']);
  });

  // One rule accepted, another broken since: the accepted line says so, the open one does not.
  it('a line already accepted is marked; the open one is not', async () => {
    const accepted: TeamRuleFinding = {
      kind: 'reserves',
      status: 'breaks',
      numbers: { count: 2, max: 1 },
      personIds: [],
      reason: null,
      acceptable: true,
      accepted: true,
    };
    const open: TeamRuleFinding = {
      ...accepted,
      kind: 'club_mixed',
      numbers: { best: 3, max: 2 },
      accepted: false,
    };
    await cellOf({ verdict: 'breaks', findings: [accepted, open], rulesUnreadable: false });
    const lines = [...document.body.querySelectorAll('p')].map((p) => p.textContent);
    expect(lines).toContain('2 Reserves: at most 1. (accepted)');
    expect(lines).toContain('3 of one Club on the seats: at most 2.');
  });

  it('a met rule has no line; a rule that does not hold has one', async () => {
    const met: TeamRuleFinding = {
      kind: 'reserves',
      status: 'meets',
      numbers: { count: 0, max: 1 },
      personIds: [],
      reason: null,
      acceptable: false,
      accepted: false,
    };
    const open: TeamRuleFinding = {
      ...met,
      kind: 'club_same',
      status: 'incomplete',
      numbers: { best: 2, min: 3 },
    };
    await cellOf({ verdict: 'incomplete', findings: [met, open], rulesUnreadable: false });
    expect(document.body.textContent).not.toContain('Reserves: at most');
    expect(document.body.textContent).toContain('2 of one Club on the seats: at least 3.');
  });
});

/**
 * C12 (slice 7b, Call 56): Lina keeps score and may not read a gender. The API takes Paris's women
 * finding ("Zoé: gender not known") out of her list and says one is withheld; the chip keeps the
 * whole verdict.
 */
describe('a finding withheld from a reader without contact rights', () => {
  const withheld: TeamComposition = {
    verdict: 'missing',
    findings: [],
    rulesUnreadable: false,
    withheld: true,
  };
  const lines = () => [...document.body.querySelectorAll('p')].map((p) => p.textContent);

  it('says another rule needs attention (a missing datum is not "not met"), and names no one', async () => {
    await cellOf(withheld);
    expect(chip('Missing data')).toBeDefined();
    expect(lines()).toEqual(['Another team rule needs attention. Only the organisers see which.']);
    expect(document.body.textContent).not.toContain('gender not known');
  });

  it('says it in French', async () => {
    await cellOf(withheld, undefined, 'fr');
    expect(lines()).toEqual([
      "Une autre règle d'équipe est à vérifier. Seuls les organisateurs voient laquelle.",
    ]);
  });
});

/** "Accept as it is" on a row (slice 7a T11; Calls 15, 36): the API says what may be accepted. */
describe('"Accept as it is"', () => {
  const found = (over: Partial<TeamRuleFinding>): TeamRuleFinding => ({
    kind: 'club_mixed',
    status: 'breaks',
    numbers: { best: 3, max: 2 },
    personIds: [],
    reason: null,
    acceptable: true,
    accepted: false,
    ...over,
  });
  const sizeOf = (acceptable: boolean) =>
    found({ kind: 'size', numbers: { size: 4, min: 3, max: 3 }, acceptable });
  const accept = () =>
    [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Accept as it is');
  const kindsSent = (onAccept: ReturnType<typeof spy>) =>
    onAccept.mock.calls.flatMap(([findings]) => findings.map((finding) => finding.kind));
  const spy = () => vi.fn<AcceptFindings>(async () => undefined);

  // The API marks `acceptable` (a `breaks` or `missing` finding only): the cell reads it alone.
  it('sends the findings the API says acceptable and not accepted, and no other', async () => {
    const onAccept = spy();
    const findings = [
      found({}),
      found({ kind: 'team_rating_total', status: 'missing', reason: 'rating_not_taken' }),
      found({
        kind: 'club_same',
        status: 'incomplete',
        numbers: { best: 2, min: 3 },
        acceptable: false,
      }),
      found({ kind: 'reserves', numbers: { count: 2, max: 1 }, accepted: true }),
      sizeOf(false),
    ];
    await cellOf({ verdict: 'breaks', findings, rulesUnreadable: false }, onAccept);
    await act(async () => accept()!.click());
    expect(kindsSent(onAccept)).toEqual(['club_mixed', 'team_rating_total']);
  });

  // Call 36: Lyon fought with 4 seats, then the size rule became 3 to 3.
  it('Lyon’s size, acceptable once it fought: the button, which sends [size]', async () => {
    const onAccept = spy();
    await cellOf({ verdict: 'breaks', findings: [sizeOf(true)], rulesUnreadable: false }, onAccept);
    expect(document.body.textContent).toContain('Size 4: from 3 to 3.');
    await act(async () => accept()!.click());
    expect(onAccept.mock.calls).toEqual([
      [[{ kind: 'size', status: 'breaks', numbers: { size: 4, min: 3, max: 3 }, personIds: [] }]],
    ]);
  });

  // The row names who has no known gender to an editor; the acceptance does not send it.
  it('sends the people of a finding, but nobody for the women rule', async () => {
    const onAccept = spy();
    const findings = [
      found({ kind: 'member_rating', numbers: { max: 1600 }, personIds: ['p-1'] }),
      found({
        kind: 'women',
        status: 'missing',
        numbers: { count: 0, min: 1 },
        personIds: ['p-2'],
        reason: 'gender_unknown',
      }),
    ];
    await cellOf({ verdict: 'breaks', findings, rulesUnreadable: false }, onAccept);
    await act(async () => accept()!.click());
    expect(onAccept.mock.calls[0]![0].map(({ kind, personIds }) => [kind, personIds])).toEqual([
      ['member_rating', ['p-1']],
      ['women', []],
    ]);
  });

  it('a size the team can still change: no button, its dialog changes it', async () => {
    await cellOf({ verdict: 'breaks', findings: [sizeOf(false)], rulesUnreadable: false }, spy());
    expect(accept()).toBeUndefined();
  });

  it('no button where the Event takes no write', async () => {
    await cellOf({ verdict: 'breaks', findings: [found({})], rulesUnreadable: false });
    expect(accept()).toBeUndefined();
  });

  it('reads its help with the button', async () => {
    await cellOf({ verdict: 'breaks', findings: [found({})], rulesUnreadable: false }, spy());
    const help = document.getElementById(accept()!.getAttribute('aria-describedby') ?? '');
    expect(help?.textContent).toBe(
      'For this roster only. A change of its members or of the rule cancels it.',
    );
  });
});
