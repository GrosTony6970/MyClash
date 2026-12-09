import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { statusPillTone, type StatusSemantic } from '@myclash/ui';
import type { TeamComposition, TeamRuleFinding } from '@myclash/types/team-rules';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { LYON } from '../teams-page.fixtures';
import { TeamRulesCell } from './TeamRulesCell';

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

async function cellOf(composition: TeamComposition) {
  page = await openEventPage(<TeamRulesCell team={{ ...LYON, composition }} />, {});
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
