import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import type { AssignmentReport } from '@myclash/types/person-assignments';
import { API, EVENT_ID, openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { DeleteParticipantModal } from './DeleteParticipantModal';

/**
 * The refusals of a Fighter's delete in the remove-a-participant window (ruling 1051).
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
        'This fighter is named in a forfeit in this tournament, which stays in the results. Withdraw them instead, if they are not out already.',
      ),
    );

    expect(path).toBe(`/api/v1/persons/p-1?force=true&eventId=${EVENT_ID}`);
    expect(onDeleted).toHaveBeenCalledWith({
      succeeded: [],
      skipped: [
        {
          name: 'Anna Roux',
          reason:
            'Ce combattant est nommé dans un forfait, qui reste dans les résultats. Utilisez plutôt « Retirer » dans l’onglet du tournoi, s’il n’est pas déjà retiré ou disqualifié.',
        },
      ],
    });
  });

  // Marc opens the window, a pad starts Anna's bout, he presses Delete: the API's first check refuses.
  it.each([
    [
      't-1',
      'en',
      'A bout this person fights or referees in has started or ended, so nothing of theirs was deleted. Use “Withdraw” on the tournament’s tab instead, if they are not out already: the results stay.',
    ],
    [
      't-1',
      'fr',
      'Un combat où cette personne combat ou arbitre a commencé ou est terminé : rien n’a été supprimé pour elle. Utilisez plutôt « Retirer » dans l’onglet du tournoi, si elle n’est pas déjà retirée ou disqualifiée : les résultats restent.',
    ],
    [
      null,
      'en',
      'A bout this person fights or referees in has started or ended, or a bout of their team is running, so nothing of theirs was deleted. If it is their team’s bout, delete them once it has ended. In a tournament they entered on their own, use “Withdraw” on its tab, if they are not out already: the results stay.',
    ],
    [
      null,
      'fr',
      'Un combat où cette personne combat ou arbitre a commencé ou est terminé, ou un combat de son équipe est en cours : rien n’a été supprimé pour elle. Si c’est un combat de son équipe, supprimez-la une fois qu’il est terminé. Dans un tournoi où elle est inscrite à titre individuel, utilisez « Retirer » dans l’onglet du tournoi, si elle n’est pas déjà retirée ou disqualifiée : les résultats restent.',
    ],
  ] as const)(
    'says a bout started, never the sentence with an id (scope %s, %s)',
    async (tournamentId, locale, reason) => {
      const button =
        locale === 'en'
          ? 'Force delete and remove from everywhere'
          : 'Supprimer de force, de partout';
      const { onDeleted } = await pressDelete(
        { tournamentId, locale, button },
        refused(
          'registration_has_started_bouts',
          'Cannot force-delete person p-1 from event ev1: blocking matches in status SB-P1-M01 (running).',
        ),
      );
      expect(onDeleted).toHaveBeenCalledWith({
        succeeded: [],
        skipped: [{ name: 'Anna Roux', reason }],
      });
    },
  );

  // Both deletes take the unplayed bouts with them: this 409 says a bout was made or started since
  // their checks, so the shared words ("Use Unassign from") would send Marc back to what he just did.
  const UNASSIGN = ['t-1', '/api/v1/registrations/reg-1/force-delete'] as const;
  const WHOLE_EVENT = [null, `/api/v1/persons/p-1?force=true&eventId=${EVENT_ID}`] as const;
  it.each([
    [
      ...UNASSIGN,
      'en',
      'A bout of this fighter was made or started in the meantime, and their other unplayed bouts may be deleted already. Use “Withdraw” on the tournament’s tab instead, if they are not out already: the results stay.',
    ],
    [
      ...UNASSIGN,
      'fr',
      'Un combat de ce combattant a été créé ou a commencé entre-temps, et ses autres combats non joués sont peut-être déjà supprimés. Utilisez plutôt « Retirer » dans l’onglet du tournoi, s’il n’est pas déjà retiré ou disqualifié : les résultats restent.',
    ],
    [
      ...WHOLE_EVENT,
      'en',
      'A bout of this fighter was made or started in the meantime, and their team places and other unplayed bouts may be gone already. Use “Withdraw” on the tab of each tournament they entered on their own instead, if they are not out already: the results stay.',
    ],
    [
      ...WHOLE_EVENT,
      'fr',
      'Un combat de ce combattant a été créé ou a commencé entre-temps, et ses places en équipe et ses autres combats non joués ont peut-être déjà disparu. Utilisez plutôt « Retirer » dans l’onglet de chaque tournoi où il est inscrit à titre individuel, s’il n’est pas déjà retiré ou disqualifié : les résultats restent.',
    ],
  ] as const)(
    'says Withdraw when a bout met the delete (scope %s, %s, %s)',
    async (tournamentId, route, locale, reason) => {
      const { onDeleted, path } = await pressDelete(
        {
          tournamentId,
          locale,
          button:
            locale === 'en'
              ? 'Force delete and remove from everywhere'
              : 'Supprimer de force, de partout',
        },
        refused(
          'registration_has_bouts',
          'This fighter has bouts in this tournament. Use "Unassign from" the tournament in the participant list, which deletes the unplayed bouts, or withdraw the fighter.',
        ),
      );

      expect(path).toBe(route);
      expect(onDeleted).toHaveBeenCalledWith({
        succeeded: [],
        skipped: [{ name: 'Anna Roux', reason }],
      });
    },
  );
});
