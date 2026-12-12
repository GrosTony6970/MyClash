import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import {
  EFFECTIVE_RULES,
  TOURNAMENT_READS,
  TOURNAMENT_ROW,
} from '../[tournamentId]/settings/page.fixtures';
import { Step3MatchRules } from '../new/_wizard/Step3MatchRules';

/**
 * How a team bout runs (wizard plan, decision 8): three cards on a team Tournament's Match rules,
 * each showing only its own settings. Relay offers every swap rule but survivor's; Survivor sets
 * only the points each Fighter may take; a bout scored in venues cannot be Survivor, and the card
 * says why in the scoring's own words.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
  useSearchParams: () => new URLSearchParams('id=t-1&step=3'),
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

async function openStep(format: Record<string, unknown> = {}) {
  const row = {
    ...TOURNAMENT_ROW,
    entrant_kind: 'team',
    team_default_size: 4,
    effectiveRules: { ...EFFECTIVE_RULES, matchFormat: normalizeMatchFormatConfig(format) },
  };
  page = await openEventPage(
    <Step3MatchRules
      tournamentId="t-1"
      onFinish={async () => {}}
      onBack={() => {}}
      readOnly={false}
    />,
    { ...TOURNAMENT_READS, '/api/v1/tournaments/t-1': row, '/api/v1/tournaments/t-1/teams': [] },
  );
}

const radios = () => [
  ...document.querySelectorAll<HTMLInputElement>('fieldset input[type="radio"][value]'),
];
const card = (value: string) => radios().find((r) => r.value === value)!;
const describedBy = (input: HTMLInputElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
/** The options of the "Who swaps" select, or null when it is not shown. */
function whoOptions(): string[] | null {
  const label = [...document.querySelectorAll('label')].find((l) => l.textContent === 'Who swaps');
  if (!label) return null;
  const select = document.getElementById(label.htmlFor) as HTMLSelectElement;
  return [...select.options].map((o) => o.value);
}

describe('the team bout cards', () => {
  it('offers Relay, Survivor and a Series of duels; Relay holds every swap rule but survivor’s', async () => {
    await openStep();
    expect(radios().map((r) => r.value)).toEqual(['relay', 'survivor', 'duels']);
    expect(card('relay').checked).toBe(true);
    expect(whoOptions()).toEqual(['none', 'together', 'alternating']);
  });

  it('under Survivor: no "Who swaps", the points each Fighter may take', async () => {
    await openStep();
    await act(async () => card('survivor').click());
    expect(card('survivor').checked).toBe(true);
    expect(whoOptions()).toBeNull();
    expect(document.body.textContent).toContain('Each fighter may take');
  });

  it('closes Survivor on a bout scored in venues, with the scoring’s reason', async () => {
    await openStep({ scoringUnit: 'venues' });
    expect(card('survivor').disabled).toBe(true);
    expect(describedBy(card('survivor'))).toContain('cannot be played on a bout scored in venues');
    expect(card('duels').disabled).toBe(false);
  });
});
