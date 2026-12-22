import { act } from 'react';
import type { MedalProposal } from '@myclash/types/medal-proposals';
import {
  answer,
  dashboardOf,
  DASHBOARD,
  openProfile,
  press,
  profileOf,
  SAVE,
} from './fighter-profile-page.fixtures';
import type { FighterProfile } from './profile-form';

/** The profile page of a Fighter whose HEMA Ratings page is stubbed. Every name is invented. */

export const LOOK = 'GET /api/v1/fighters/me/hema-ratings/medal-proposals';
export const NUMBER = '990001';

export const proposalOf = (patch: Partial<MedalProposal> = {}): MedalProposal => ({
  key: '1|A',
  competition: 'Open de Test',
  year: 2025,
  rank: 1,
  weapon: 'Longsword',
  division: 'Mixed Steel Longsword',
  stage: 'Gold Medal Match',
  outcome: 'WIN',
  sure: true,
  mayCountFromMyClash: false,
  ...patch,
});

export const found = (...proposals: MedalProposal[]) => answer(200, { proposals });

type Answer = ReturnType<typeof answer>;

/** Opens the page. `look` answers the button; a save is recorded, then answered by `save`. */
export async function openPage({
  profile = { hema_ratings_id: NUMBER },
  look = found(),
  save = (body) => answer(200, profileOf({ ...profile, medals: body.medals as never }))({}),
  ...options
}: {
  profile?: Partial<FighterProfile>;
  look?: Answer;
  save?: Answer;
  locale?: 'en' | 'fr';
  onDirtyChange?: (dirty: boolean) => void;
} = {}) {
  const saves: Array<Record<string, unknown>> = [];
  const routes = {
    [DASHBOARD]: answer(200, dashboardOf(profile)),
    'GET /api/v1/weapons': answer(200, [
      { id: 'w-1', name: 'Longsword' },
      { id: 'w-2', name: 'Sabre' },
    ]),
    [LOOK]: look,
    [SAVE]: ((body) => {
      saves.push(body);
      return save(body);
    }) as Answer,
  };
  const { asked } = await openProfile(routes, options);
  return { asked, saves, routes };
}

/** Opens the page and its list. */
export async function openList(...proposals: MedalProposal[]) {
  const opened = await openPage({ look: found(...proposals) });
  await press('Look on HEMA Ratings');
  return opened;
}

export const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

/** One line of the list, by words of its own. */
export const line = (words: string) =>
  [...dialog()!.querySelectorAll('li')].find((li) => li.textContent!.includes(words))!;
export const box = (words: string) =>
  line(words).querySelector<HTMLInputElement>('input[type="checkbox"]')!;

export function choose(select: HTMLSelectElement, value: string) {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** The medals of the form, as the Fighter reads them in its boxes. */
export const formMedals = () =>
  [...document.querySelectorAll('[data-testid="medal-row"]')].map((row) =>
    [...row.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')].map(
      (field) => field.value,
    ),
  );
