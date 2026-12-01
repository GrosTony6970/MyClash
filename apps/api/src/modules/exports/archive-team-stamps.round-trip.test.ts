import { describe, expect, it } from 'vitest';
import type { MyClashArchive } from './archive.types';
import { makeService } from './archive.fixtures';

/**
 * A team bout whose hit, card and protest say who was on the piste (0297), exported and restored:
 * each stamp names the copy's own Slot. In both scopes, since `team_slots` is carried in both.
 *
 * Anna holds Lyon's Slot 1 (`ts-anna`), Paul holds Paris's Slot 2 (`ts-paul`). Lyon is in red. The
 * second hit carries a number and no Slot (ruling 1179).
 */
const CONFIRMATION = 'RESTORE MYCLASH ARCHIVE';

const ROWS = {
  events: [
    { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'completed' },
    { id: 'event-2', organization_id: 'org-1', slug: 'other', name: 'Other', status: 'draft' },
  ],
  tournaments: [{ id: 't-1', event_id: 'event-1', slug: 'ls', name: 'LS', entrant_kind: 'team' }],
  persons: [
    { id: 'p-anna', event_id: 'event-1', given_name: 'Anna', family_name: 'A' },
    { id: 'p-paul', event_id: 'event-1', given_name: 'Paul', family_name: 'P' },
  ],
  teams: [
    { id: 'tm-lyon', tournament_id: 't-1', name: 'Lyon', slug: 'lyon', size: 3 },
    { id: 'tm-paris', tournament_id: 't-1', name: 'Paris', slug: 'paris', size: 3 },
  ],
  team_slots: [
    { id: 'ts-anna', team_id: 'tm-lyon', tournament_id: 't-1', position: 1, person_id: 'p-anna' },
    { id: 'ts-paul', team_id: 'tm-paris', tournament_id: 't-1', position: 2, person_id: 'p-paul' },
  ],
  phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
  match_rules: [{ id: 'mr-1', tournament_id: 't-1', ruleset_code: 'TF_v1', digest: 'd' }],
  matches: [
    {
      id: 'm-1',
      phase_id: 'ph-1',
      status: 'completed',
      red_team_id: 'tm-lyon',
      blue_team_id: 'tm-paris',
      match_rules_id: 'mr-1',
    },
  ],
  exchanges: [
    {
      id: 'ex-1',
      match_id: 'm-1',
      client_uuid: 'cu-ex-1',
      sequence: 1,
      red_team_slot_id: 'ts-anna',
      red_position: 1,
      blue_team_slot_id: 'ts-paul',
      blue_position: 2,
    },
    {
      id: 'ex-2',
      match_id: 'm-1',
      client_uuid: 'cu-ex-2',
      sequence: 2,
      red_team_slot_id: null,
      red_position: 3,
      blue_team_slot_id: 'ts-paul',
      blue_position: 2,
    },
  ],
  match_penalties: [
    {
      id: 'mp-1',
      match_id: 'm-1',
      client_uuid: 'cu-mp-1',
      team_id: 'tm-lyon',
      sequence: 1,
      team_slot_id: 'ts-anna',
      position: 1,
    },
  ],
  match_protests: [
    {
      id: 'mpr-1',
      match_id: 'm-1',
      client_uuid: 'cu-mpr-1',
      tournament_id: 't-1',
      team_id: 'tm-paris',
      sequence: 2,
      team_slot_id: 'ts-paul',
      position: 2,
    },
  ],
};

type Service = ReturnType<typeof makeService>['service'];

const SCOPES = [
  {
    scope: 'event',
    generate: (service: Service) =>
      service.generateEventArchive('event-1', 'user-1', { include: 'scoring' }),
    target: { targetOrganizationId: 'org-1' },
  },
  {
    scope: 'tournament',
    generate: (service: Service) =>
      service.generateTournamentArchive('t-1', 'user-1', { include: 'scoring' }),
    target: { targetEventId: 'event-2' },
  },
] as const;

const restore = (service: Service, archive: MyClashArchive, target: object) =>
  service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
    ...target,
    confirmation: CONFIRMATION,
  });

describe.each(SCOPES)('the slot stamps of an archive ($scope scope)', ({ generate, target }) => {
  it("name the copy's own Slots, and keep their numbers", async () => {
    const { service, inserted } = makeService(structuredClone(ROWS));
    await restore(service, await generate(service), target);

    const slotAt = (position: number) =>
      inserted.team_slots?.find((slot) => slot['position'] === position)?.['id'];
    const [anna, paul] = [slotAt(1), slotAt(2)];
    expect([typeof anna, typeof paul]).toEqual(['string', 'string']);
    expect(['ts-anna', 'ts-paul']).not.toContain(anna);
    expect(['ts-anna', 'ts-paul']).not.toContain(paul);

    expect(inserted.exchanges).toEqual([
      expect.objectContaining({
        red_team_slot_id: anna,
        red_position: 1,
        blue_team_slot_id: paul,
        blue_position: 2,
      }),
      expect.objectContaining({
        red_team_slot_id: null,
        red_position: 3,
        blue_team_slot_id: paul,
        blue_position: 2,
      }),
    ]);
    expect(inserted.match_penalties).toEqual([
      expect.objectContaining({ team_slot_id: anna, position: 1 }),
    ]);
    expect(inserted.match_protests).toEqual([
      expect.objectContaining({ team_slot_id: paul, position: 2 }),
    ]);
  });

  it('that name a Slot the archive does not carry refuse the restore, with nothing written', async () => {
    const { service, inserted } = makeService(structuredClone(ROWS));
    const archive = await generate(service);
    archive.data.teamSlots = archive.data.teamSlots?.filter((slot) => slot['id'] !== 'ts-paul');

    await expect(restore(service, archive, target)).rejects.toThrow(
      'This archive refers to 3 record(s) it does not contain, so it cannot be restored: exchanges.blue_team_slot_id ts-paul, exchanges.blue_team_slot_id ts-paul, match_protests.team_slot_id ts-paul.',
    );
    expect(inserted).toEqual({});
  });
});
