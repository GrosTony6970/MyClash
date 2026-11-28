import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type { AssignmentReport } from '@myclash/types/person-assignments';
import { API, EVENT_ID, openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { DeleteParticipantModal } from './DeleteParticipantModal';

/**
 * The remove-a-participant window speaks the reader's language (hard rule 6, ruling 1125a): its
 * title and its force-delete button. The story: a French organiser deletes Anna, then Anna and
 * Ben, then removes them from one tournament.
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

const report = (personId: string): AssignmentReport => ({
  personId,
  pools: [],
  bracketSlots: [],
  matchesAsFighter: [],
  matchesAsReferee: [],
  refereeAssignments: [],
  teamSeats: [],
  blockingMatches: [],
  hasBlockingMatch: false,
});
const ANNA = { id: 'p-1', displayName: 'Anna Roux' };
const BEN = { id: 'p-2', displayName: 'Ben Petit' };
const reads = {
  [`/api/v1/events/${EVENT_ID}/persons/p-1/assignments`]: report('p-1'),
  [`/api/v1/events/${EVENT_ID}/persons/p-2/assignments`]: report('p-2'),
  [`/api/v1/events/${EVENT_ID}/persons/p-1/assignments?tournamentId=t-1`]: report('p-1'),
};

let page: OpenedPage | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
});

async function openModal(persons: Array<typeof ANNA>, tournamentId: string | null) {
  page = await openEventPage(
    <DeleteParticipantModal
      apiUrl={API}
      eventId={EVENT_ID}
      persons={persons}
      tournamentId={tournamentId}
      registrationsInScope={[]}
      onClose={() => undefined}
      onDeleted={() => undefined}
    />,
    reads,
    {},
    { locale: 'fr' },
  );
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
  const buttons = [...dialog.querySelectorAll('button')].map((b) => b.textContent);
  return { text: dialog.textContent ?? '', buttons };
}

describe('the remove-a-participant window, in French', () => {
  it('names one participant’s delete and its button', async () => {
    const { text, buttons } = await openModal([ANNA], null);
    expect(text).toContain('Supprimer le participant');
    expect(buttons).toContain('Supprimer de force, de partout');
  });

  it('counts several participants in its title and its button', async () => {
    const { text, buttons } = await openModal([ANNA, BEN], null);
    expect(text).toContain('Supprimer 2 participants');
    expect(buttons).toContain('Supprimer de force 2 sur 2');
  });

  it('names a removal from one tournament', async () => {
    const { text } = await openModal([ANNA], 't-1');
    expect(text).toContain('Retirer les participants de ce tournoi');
    expect(text).not.toContain('Remove participants');
  });
});
