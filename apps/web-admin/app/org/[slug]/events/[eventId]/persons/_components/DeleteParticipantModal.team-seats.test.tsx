import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest, type ApiFailure } from '@myclash/api-client';
import type { AssignmentReport } from '@myclash/types/person-assignments';
import { API, EVENT_ID, openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { DeleteParticipantModal } from './DeleteParticipantModal';
import { personInTeamMessage } from './person-in-team';

/**
 * Anna holds seat 2 of Lyon Blades (Team Open), as its captain, and is a Reserve of Rome (Team
 * Sabre). Before a force delete, the window says what it empties (ruling 1107).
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
  teamSeats: [
    {
      teamName: 'Lyon Blades',
      tournamentId: 't-open',
      tournamentName: 'Team Open',
      position: 2,
      captain: true,
    },
    {
      teamName: 'Rome',
      tournamentId: 't-sabre',
      tournamentName: 'Team Sabre',
      position: null,
      captain: false,
    },
  ],
  blockingMatches: [],
  hasBlockingMatch: false,
};

let page: OpenedPage | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
});

describe('a Person on a team in the remove-a-participant window', () => {
  it('lists the seat it empties and the Reserve place it removes', async () => {
    page = await openEventPage(
      <DeleteParticipantModal
        apiUrl={API}
        eventId={EVENT_ID}
        persons={[{ id: 'p-1', displayName: 'Anna Roux' }]}
        tournamentId={null}
        registrationsInScope={[]}
        onClose={() => undefined}
        onDeleted={() => undefined}
      />,
      { [`/api/v1/events/${EVENT_ID}/persons/p-1/assignments`]: REPORT },
    );

    const items = [...document.body.querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toEqual([
      'Seat 2 of Lyon Blades — emptied (captain) — Team Open',
      'Reserve of Rome — removed — Team Sabre',
    ]);
    expect(document.body.textContent).not.toContain('No active assignments.');
  });
});

const refused = (details: Record<string, unknown>): ApiFailure => ({
  kind: 'http',
  status: 409,
  detail: 'This Person is on a team. A force delete empties their seat.',
  validationErrors: null,
  code: 'CONFLICT',
  details,
});

describe('the refusal of a delete of a Person on a team', () => {
  const lyon = { teams: [{ team: 'Lyon Blades', tournament: 'Team Open' }] };

  // A roster save named her again during the force delete: the server answers person_in_team.
  it('says why the force delete was refused, in French with the team in it', async () => {
    const onDeleted = vi.fn();
    page = await openEventPage(
      <DeleteParticipantModal
        apiUrl={API}
        eventId={EVENT_ID}
        persons={[{ id: 'p-1', displayName: 'Anna Roux' }]}
        tournamentId={null}
        registrationsInScope={[]}
        onClose={() => undefined}
        onDeleted={onDeleted}
      />,
      { [`/api/v1/events/${EVENT_ID}/persons/p-1/assignments`]: REPORT },
      {},
      { locale: 'fr' },
    );
    vi.mocked(apiRequest).mockResolvedValue({
      ok: false,
      ...refused({ reason: 'person_in_team', params: lyon }),
    });

    const force = [...document.body.querySelectorAll('button')].find(
      (b) => b.textContent === 'Supprimer de force, de partout',
    );
    await act(async () => force!.click());
    await page.settle();

    expect(vi.mocked(apiRequest).mock.calls.at(-1)?.[1]).toBe(
      `/api/v1/persons/p-1?force=true&eventId=${EVENT_ID}`,
    );
    expect(onDeleted).toHaveBeenCalledWith({
      succeeded: [],
      skipped: [{ name: 'Anna Roux', reason: 'Dans une équipe : Lyon Blades (Team Open).' }],
    });
  });

  it('names the team and its Tournament, in French too', () => {
    const failure = refused({ reason: 'person_in_team', params: lyon });
    expect(personInTeamMessage(failure, createTranslator(getMessages('en')))).toBe(
      'On a team: Lyon Blades (Team Open).',
    );
    expect(personInTeamMessage(failure, createTranslator(getMessages('fr')))).toBe(
      'Dans une équipe : Lyon Blades (Team Open).',
    );
  });

  it('says it without a name when the server named none', () => {
    const failure = refused({ reason: 'person_in_team', params: { teams: [] } });
    expect(personInTeamMessage(failure, createTranslator(getMessages('fr')))).toBe(
      'Dans une équipe.',
    );
  });

  // Ruling 1195, and 1277's words.
  it('says a member who left was on a team when a bout was played or due, in both languages', () => {
    const failure = refused({ reason: 'person_fought_for_team' });
    expect(personInTeamMessage(failure, createTranslator(getMessages('en')))).toBe(
      'This Person was on a team when one of its bouts was played or due. A force delete keeps those bouts and removes her name.',
    );
    expect(personInTeamMessage(failure, createTranslator(getMessages('fr')))).toBe(
      'Cette personne faisait partie d’une équipe quand l’un de ses assauts s’est joué ou était prévu. Une suppression forcée conserve ces assauts et retire son nom.',
    );
  });

  it('leaves any other refusal to the usual words', () => {
    const failure = refused({ reason: 'tournament_full', params: lyon });
    expect(personInTeamMessage(failure, createTranslator(getMessages('en')))).toBeNull();
  });
});
