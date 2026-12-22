import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, EVENTS_READ, type } from '../archived-page.fixtures';
import {
  LYON,
  READS,
  TEAMS,
  body,
  closePage,
  dialog,
  field,
  fill,
  listReads,
  open,
  press,
  refused,
  sent,
  settle,
  type Answer,
} from './teams-page.fixtures';

/**
 * The Teams page (Team Tournaments, slice 1b-1): the teams of the Event's team Tournaments, and
 * their create, save, delete and logo, each sent to `tournaments/:id/teams` (T3). Every refusal
 * the API names is said in words. A team's members: `page.members.test.tsx`.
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

describe('the Teams page', () => {
  it('lists the teams of the team Tournament: logo, name, size, seed', async () => {
    await open();
    const rows = [...body().querySelectorAll('[data-testid="team-row"]')];
    expect(rows.map((r) => r.textContent)).toEqual(['Lyon Blades31EditTake outDelete']);
    expect(rows[0]!.querySelector('img')?.getAttribute('src')).toBe('http://img.test/lyon.png');
    // One team Tournament: no tabs to pick it.
    expect(body().querySelector('[role="tablist"][aria-label="Team tournaments"]')).toBeNull();
  });

  it('offers a tab per team Tournament, and none for an individual one', async () => {
    const tournaments = READS[`/api/v1/events/${EVENT_ID}/tournaments`];
    await open({
      ...READS,
      [`/api/v1/events/${EVENT_ID}/tournaments`]: [
        ...tournaments,
        { id: 'tt-2', name: 'Team Sabre', status: 'draft', entrant_kind: 'team' },
      ],
    });
    const tabs = body().querySelector('[role="tablist"][aria-label="Team tournaments"]');
    expect([...tabs!.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Team Longsword',
      'Team Sabre',
    ]);
  });

  it('creates a team: its size starts at the Tournament default, and the body is what was typed', async () => {
    await open();
    await press('Add a team');
    expect(field<HTMLInputElement>('team-size').value).toBe('4');
    expect([...field('team-seats').querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Fighter 1',
      'Fighter 2',
      'Fighter 3',
      'Fighter 4',
    ]);
    await fill('team-name', '  Paris Steel ');
    await act(async () => type(field<HTMLSelectElement>('team-color'), 'green'));
    await fill('team-seed', '2');
    await press('Add', dialog()!);

    expect(sent).toEqual([
      {
        method: 'POST',
        path: TEAMS,
        body: { name: 'Paris Steel', size: 4, color: 'green', seed: 2 },
      },
    ]);
    expect(dialog()).toBeNull();
    expect(body().textContent).toContain('Team created.');
  });

  it('a create with no size and no colour leaves both out, for the Tournament default', async () => {
    await open();
    await press('Add a team');
    await fill('team-size', '');
    await fill('team-name', 'Paris Steel');
    await press('Add', dialog()!);
    expect(sent[0]!.body).toEqual({ name: 'Paris Steel' });
  });

  // The size unchanged, the members write is not sent: a rename during a bout is taken (call 19).
  it('saves a team: what changed, a cleared colour and seed sent as null', async () => {
    await open();
    await press('Edit');
    expect(field<HTMLInputElement>('team-size').value).toBe('3');
    expect(field('team-seats').querySelectorAll('li')).toHaveLength(3);
    await fill('team-name', 'Lyon Blades II');
    await act(async () => type(field<HTMLSelectElement>('team-color'), ''));
    await fill('team-seed', '');
    await press('Save', dialog()!);

    expect(sent).toEqual([
      {
        method: 'PATCH',
        path: `${TEAMS}/team-1`,
        body: { name: 'Lyon Blades II', color: null, seed: null },
      },
    ]);
    expect(body().textContent).toContain('Team saved.');
  });

  it('Save with nothing changed sends nothing, and closes', async () => {
    await open();
    await press('Edit');
    await press('Save', dialog()!);
    expect(sent).toEqual([]);
    expect(dialog()).toBeNull();
    expect(body().textContent).toContain('Team saved.');
  });

  it('saves a new size through the members write first, then the other fields that changed', async () => {
    await open();
    await press('Edit');
    await fill('team-size', '4');
    await fill('team-seed', '2');
    await press('Save', dialog()!);

    expect(sent).toEqual([
      {
        method: 'PUT',
        path: `${TEAMS}/team-1/members`,
        body: {
          size: 4,
          seats: [],
          reserves: [],
          captainPersonId: null,
          expected: { size: 3, members: [] },
        },
      },
      {
        method: 'PATCH',
        path: `${TEAMS}/team-1`,
        body: { seed: 2 },
      },
    ]);
    expect(body().textContent).toContain('Team saved.');
  });

  it('says team_size_locked in words, sends nothing more, and reads the list again', async () => {
    await open(READS, refused(409, 'CONFLICT', { reason: 'team_size_locked' }));
    await press('Edit');
    await fill('team-size', '4');
    const before = listReads();
    await press('Save', dialog()!);

    expect(sent.map((write) => write.method)).toEqual(['PUT']);
    expect(dialog()?.textContent).toContain(
      'A bout of this team has started, so its size cannot change.',
    );
    expect(listReads()).toBe(before + 1);
  });

  // The members write taken, the save refused: the dialog says the seats are saved, and its next
  // save compares with the team that write answered, so it sends no members write again.
  it('says the seats are saved when the rest is refused, and then saves the rest alone', async () => {
    const lyon4 = { ok: true, data: { ...LYON, size: 4 } } as Answer;
    const nameTaken = refused(409, 'CONFLICT', { reason: 'team_name_taken' });
    await open(READS, (method) => (method === 'PUT' ? lyon4 : nameTaken));
    await press('Edit');
    await fill('team-size', '4');
    await fill('team-name', 'Paris Steel');
    const before = listReads();
    await press('Save', dialog()!);

    expect(dialog()?.textContent).toContain(
      'The seats are saved, the rest is not: Another team of this tournament has this name.',
    );
    expect(listReads()).toBe(before + 2);
    await fill('team-name', 'Lyon Steel');
    await press('Save', dialog()!);
    expect(sent.map((write) => `${write.method} ${write.path}`)).toEqual([
      `PUT ${TEAMS}/team-1/members`,
      `PATCH ${TEAMS}/team-1`,
      `PATCH ${TEAMS}/team-1`,
    ]);
  });

  it('deletes a team once the organiser says yes, and not on Cancel', async () => {
    await open();
    await press('Delete');
    expect(dialog()?.textContent).toContain('Delete Lyon Blades?');
    await press('Cancel', dialog()!);
    expect(sent).toEqual([]);
    await press('Delete');
    await press('Delete team', dialog()!);
    expect(sent).toEqual([{ method: 'DELETE', path: `${TEAMS}/team-1`, body: undefined }]);
    expect(body().textContent).toContain('Team deleted.');
  });

  it('uploads a team logo as a file, and removes it with a null', async () => {
    await open();
    await press('Edit');
    const file = new File(['x'], 'lyon.png', { type: 'image/png' });
    const picker = field<HTMLInputElement>('team-logo-file');
    Object.defineProperty(picker, 'files', { value: [file], configurable: true });
    await act(async () => picker.dispatchEvent(new Event('change', { bubbles: true })));
    await settle();
    expect(sent[0]!.method).toBe('POST');
    expect(sent[0]!.path).toBe(`${TEAMS}/team-1/logo`);
    expect((sent[0]!.body as FormData).get('file')).toBe(file);

    await press('Remove', dialog()!);
    expect(sent[1]).toEqual({ method: 'PATCH', path: `${TEAMS}/team-1`, body: { logoUrl: null } });
  });

  it('refuses a logo that is not a picture before sending it, in words', async () => {
    await open();
    await press('Edit');
    const picker = field<HTMLInputElement>('team-logo-file');
    const file = new File(['x'], 'lyon.gif', { type: 'image/gif' });
    Object.defineProperty(picker, 'files', { value: [file], configurable: true });
    await act(async () => picker.dispatchEvent(new Event('change', { bubbles: true })));
    await settle();
    expect(sent).toEqual([]);
    expect(dialog()?.textContent).toContain('Logo must be a PNG, JPEG, or WebP image.');
  });

  it.each([
    ['tournament_full', 'This tournament has its maximum number of teams.'],
    ['team_name_taken', 'Another team of this tournament has this name.'],
    [
      'team_in_bouts',
      'A bout or the bracket names this team. Remove the team from its Pool and the bracket first.',
    ],
    ['entrant_kind_mismatch', 'This tournament takes individual fighters, not teams.'],
  ])('says the 409 %s in words, in the dialog', async (reason, sentence) => {
    await open(READS, refused(409, 'CONFLICT', { reason }));
    await press('Edit');
    await fill('team-name', 'Lyon Steel');
    await press('Save', dialog()!);
    expect(dialog()?.textContent).toContain(sentence);
    expect(body().textContent).not.toContain('An English reason');
  });

  it('says the 400 team_size_required in words', async () => {
    await open(READS, refused(400, 'team_size_required', null));
    await press('Add a team');
    await fill('team-name', 'Paris Steel');
    await press('Add', dialog()!);
    expect(dialog()?.textContent).toContain(
      'This tournament has no default team size: give the team a size.',
    );
  });

  it('says a refused delete in words on the page', async () => {
    await open(READS, refused(409, 'CONFLICT', { reason: 'team_in_bouts' }));
    await press('Delete');
    await press('Delete team', dialog()!);
    expect(body().textContent).toContain(
      'A bout or the bracket names this team. Remove the team from its Pool and the bracket first.',
    );
  });

  // Another organiser deleted Lyon while this page still showed it: a write on it answers 404,
  // with the API's English line and the team's id. The screen says it in words.
  describe('a write on a team deleted meanwhile', () => {
    const gone = { ...refused(404, 'NOT_FOUND', null), detail: 'Team team-1 not found' } as Answer;
    const pickLogo = async () => {
      const picker = field<HTMLInputElement>('team-logo-file');
      const file = new File(['x'], 'lyon.png', { type: 'image/png' });
      Object.defineProperty(picker, 'files', { value: [file], configurable: true });
      await act(async () => picker.dispatchEvent(new Event('change', { bubbles: true })));
      await settle();
    };
    const writes: Array<[string, () => Promise<void>]> = [
      ['its members', () => fill('team-size', '4').then(() => press('Save', dialog()!))],
      ['its name', () => fill('team-name', 'Lyon II').then(() => press('Save', dialog()!))],
      ['its logo', pickLogo],
    ];

    it.each(writes)('says so for %s, in the dialog, never with its id', async (_, write) => {
      await open(READS, gone);
      await press('Edit');
      await write();
      expect(dialog()?.textContent).toContain('This team was deleted meanwhile: reload the page.');
      expect(body().textContent).not.toContain('team-1');
    });

    it('says so for its delete, on the page', async () => {
      await open(READS, gone);
      await press('Delete');
      await press('Delete team', dialog()!);
      expect(body().textContent).toContain('This team was deleted meanwhile: reload the page.');
      expect(body().textContent).not.toContain('team-1');
    });

    it('says so in French', async () => {
      await open(READS, gone, 'fr');
      await press('Modifier');
      await fill('team-name', 'Lyon II');
      await press('Enregistrer', dialog()!);
      expect(dialog()?.textContent).toContain(
        'Cette équipe a été supprimée entre-temps : rechargez la page.',
      );
    });
  });

  it('says a team Tournament has no team yet', async () => {
    await open({ ...READS, [TEAMS]: [] });
    expect(body().textContent).toContain('No team yet.');
    expect(body().querySelector('[data-testid="team-row"]')).toBeNull();
  });

  it('offers no write on an archived Event, whose server refuses them all', async () => {
    await open({ ...READS, [EVENTS_READ]: [{ id: EVENT_ID, name: 'Open', status: 'archived' }] });
    expect(body().querySelectorAll('[data-testid="team-row"]')).toHaveLength(1);
    const labels = [...body().querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).not.toContain('Add a team');
    expect(labels).not.toContain('Edit');
    expect(labels).not.toContain('Delete');
  });

  it('says so when the Event has no team Tournament', async () => {
    await open({
      ...READS,
      [`/api/v1/events/${EVENT_ID}/tournaments`]: [
        { id: 't-1', name: 'Longsword', status: 'draft', entrant_kind: 'individual' },
      ],
    });
    expect(body().textContent).toContain('This event has no team tournament.');
    expect(body().querySelector('[data-testid="team-row"]')).toBeNull();
  });
});
