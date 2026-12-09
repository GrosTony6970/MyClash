import { describe, expect, it } from 'vitest';
import type { MyClashArchive } from './archive.types';
import { makeService } from './archive.fixtures';

/**
 * The ratings frozen when a member was named (0304), exported and restored: each names the copy's
 * own team and Person, and keeps its weapon, its number and its date, so a copy keeps its verdicts
 * (Call 26). An acceptance is no part of an archive: a copy is judged afresh and its organiser
 * accepts again. In both scopes, since `teams` and `team_slots` are carried in both.
 *
 * Anna holds Lyon's Slot 1, rated longsword 1490 when she was named; Paul is Lyon's Reserve, unrated.
 */
const CONFIRMATION = 'RESTORE MYCLASH ARCHIVE';

const ROWS = {
  events: [
    { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'completed' },
    { id: 'event-2', organization_id: 'org-1', slug: 'other', name: 'Other', status: 'draft' },
  ],
  tournaments: [
    {
      id: 't-1',
      event_id: 'event-1',
      slug: 'ls',
      name: 'LS',
      entrant_kind: 'team',
      team_rules: [{ kind: 'team_rating_total', max: 6000, unratedAs: 1200 }],
    },
  ],
  persons: [
    { id: 'p-anna', event_id: 'event-1', given_name: 'Anna', family_name: 'A' },
    { id: 'p-paul', event_id: 'event-1', given_name: 'Paul', family_name: 'P' },
  ],
  teams: [{ id: 'tm-lyon', tournament_id: 't-1', name: 'Lyon', slug: 'lyon', size: 3 }],
  team_slots: [
    { id: 'ts-anna', team_id: 'tm-lyon', tournament_id: 't-1', position: 1, person_id: 'p-anna' },
    {
      id: 'ts-paul',
      team_id: 'tm-lyon',
      tournament_id: 't-1',
      position: null,
      person_id: 'p-paul',
    },
  ],
  team_member_ratings: [
    {
      id: 'tmr-anna',
      team_id: 'tm-lyon',
      person_id: 'p-anna',
      weapon: 'longsword',
      rating: 1490,
      rated_at: '2026-12-01T09:00:00+00:00',
    },
    {
      id: 'tmr-paul',
      team_id: 'tm-lyon',
      person_id: 'p-paul',
      weapon: 'longsword',
      rating: null,
      rated_at: '2026-12-01T09:00:00+00:00',
    },
    // A team of another Tournament: never in this archive.
    { id: 'tmr-else', team_id: 'tm-elsewhere', person_id: 'p-zoe', weapon: 'rapier', rating: 1 },
  ],
  team_rule_exceptions: [
    {
      id: 'tre-1',
      team_id: 'tm-lyon',
      kind: 'team_rating_total',
      status: 'breaks',
      roster_key: 'rk',
      rule_key: 'uk',
      accepted_by_user_id: 'user-marc',
    },
  ],
};

type Service = ReturnType<typeof makeService>['service'];

const SCOPES = [
  {
    scope: 'event',
    generate: (service: Service) =>
      service.generateEventArchive('event-1', 'user-1', { include: 'structure' }),
    target: { targetOrganizationId: 'org-1' },
  },
  {
    scope: 'tournament',
    generate: (service: Service) =>
      service.generateTournamentArchive('t-1', 'user-1', { include: 'structure' }),
    target: { targetEventId: 'event-2' },
  },
] as const;

const restore = (service: Service, archive: MyClashArchive, target: object) =>
  service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
    ...target,
    confirmation: CONFIRMATION,
  });

describe.each(SCOPES)('the frozen ratings of an archive ($scope scope)', ({ generate, target }) => {
  it("are the copy's own: its team, its Persons, each number and date kept", async () => {
    const { service, inserted } = makeService(structuredClone(ROWS));
    await restore(service, await generate(service), target);

    const idOf = (table: string, column: string, value: unknown) =>
      inserted[table]?.find((row) => row[column] === value)?.['id'];
    const lyon = idOf('teams', 'slug', 'lyon');
    const [anna, paul] = [
      idOf('persons', 'given_name', 'Anna'),
      idOf('persons', 'given_name', 'Paul'),
    ];
    const minted = [lyon, anna, paul];
    expect(minted.map((id) => typeof id)).toEqual(['string', 'string', 'string']);
    for (const id of ['tm-lyon', 'p-anna', 'p-paul']) expect(minted).not.toContain(id);

    const kept = { team_id: lyon, weapon: 'longsword', rated_at: '2026-12-01T09:00:00+00:00' };
    expect(inserted.team_member_ratings).toEqual([
      expect.objectContaining({ ...kept, person_id: anna, rating: 1490 }),
      expect.objectContaining({ ...kept, person_id: paul, rating: null }),
    ]);
    const ids = inserted.team_member_ratings!.map((row) => row['id']);
    expect(ids.filter((id) => ['tmr-anna', 'tmr-paul'].includes(id as string))).toEqual([]);
  });

  it('carry no acceptance: the copy is judged afresh', async () => {
    const { service, inserted } = makeService(structuredClone(ROWS));
    const archive = await generate(service);
    expect(JSON.stringify(archive.data)).not.toContain('tre-1');
    await restore(service, archive, target);
    expect(inserted).not.toHaveProperty('team_rule_exceptions');
  });
});
