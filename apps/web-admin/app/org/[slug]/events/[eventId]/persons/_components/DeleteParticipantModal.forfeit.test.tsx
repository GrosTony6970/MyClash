import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import type { AssignmentReport } from '@myclash/types/person-assignments';
import { API, EVENT_ID, openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { DeleteParticipantModal } from './DeleteParticipantModal';

/**
 * The two refusals of a Fighter's delete in the remove-a-participant window (ruling 1051).
 *
 * Anna is named in a forfeit of the Sabre Open. Camille, a French organiser, deletes her from the
 * Event: the window listed her under "not deleted" with the API's English sentence. Marc, in
 * English, uses "Unassign from" on Anna while a regenerated bracket gives her a new bout.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/persons',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const REPORT: AssignmentReport = {
  personId: 'p-1',
  pools: [],
  bracketSlots: [],
  matchesAsFighter: [],
  matchesAsReferee: [],
  refereeAssignments: [],
  teamSeats: [],
  blockingMatches: [],
  hasBlockingMatch: false,
};

/** The API's 409: its English sentence and its code (`registration-forfeits.ts`). */
const refused = (code: string, detail: string) => ({
  ok: false as const,
  kind: 'http' as const,
  status: 409,
  detail,
  validationErrors: null,
  code,
  details: null,
});

let page: OpenedPage | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
});

/** Opens the window for Anna, presses its delete, and answers it `refusal`. */
async function pressDelete(
  options: { tournamentId: string | null; locale: 'en' | 'fr'; button: string },
  refusal: ReturnType<typeof refused>,
) {
  const onDeleted = vi.fn();
  const query = options.tournamentId ? `?tournamentId=${options.tournamentId}` : '';
  page = await openEventPage(
    <DeleteParticipantModal
      apiUrl={API}
      eventId={EVENT_ID}
      persons={[{ id: 'p-1', displayName: 'Anna Roux' }]}
      tournamentId={options.tournamentId}
      registrationsInScope={[{ registrationId: 'reg-1', personId: 'p-1', tournamentId: 't-1' }]}
      onClose={() => undefined}
      onDeleted={onDeleted}
    />,
    { [`/api/v1/events/${EVENT_ID}/persons/p-1/assignments${query}`]: REPORT },
    {},
    { locale: options.locale },
  );
  vi.mocked(apiRequest).mockResolvedValue(refusal);
  const button = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === options.button,
  );
  await act(async () => button!.click());
  await page.settle();
  return { onDeleted, path: vi.mocked(apiRequest).mock.calls.at(-1)?.[1] };
}

describe('the refusals of a Fighter’s delete, in the window', () => {
  it('says the forfeit in French when the whole-Event delete is refused', async () => {
    const { onDeleted, path } = await pressDelete(
      { tournamentId: null, locale: 'fr', button: 'Supprimer de force, de partout' },
      refused(
        'registration_in_forfeit',
        'This fighter is named in a forfeit in this tournament, which stays in the results. Withdraw them instead.',
      ),
    );

    expect(path).toBe(`/api/v1/persons/p-1?force=true&eventId=${EVENT_ID}`);
    expect(onDeleted).toHaveBeenCalledWith({
      succeeded: [],
      skipped: [
        {
          name: 'Anna Roux',
          reason:
            'Ce combattant est nommé dans un forfait, qui reste dans les résultats. Utilisez plutôt « Retirer » dans l’onglet du tournoi.',
        },
      ],
    });
  });

  it('says the bouts in English when "Unassign from" is refused', async () => {
    const { onDeleted, path } = await pressDelete(
      { tournamentId: 't-1', locale: 'en', button: 'Force delete and remove from everywhere' },
      refused(
        'registration_has_bouts',
        'This fighter has bouts in this tournament. Use "Unassign from" the tournament in the participant list, which deletes the unplayed bouts, or withdraw the fighter.',
      ),
    );

    expect(path).toBe('/api/v1/registrations/reg-1/force-delete');
    expect(onDeleted).toHaveBeenCalledWith({
      succeeded: [],
      skipped: [
        {
          name: 'Anna Roux',
          reason:
            'This fighter has bouts. Use “Unassign from” in the list, which deletes the unplayed bouts, or withdraw the fighter.',
        },
      ],
    });
  });
});
