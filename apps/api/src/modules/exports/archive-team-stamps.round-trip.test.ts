import { describe, expect, it } from 'vitest';
import type { MyClashArchive } from './archive.types';
import { makeService } from './archive.fixtures';
import { TABLE_TO_ARCHIVE_KEY } from './archive.tables';

/**
 * A team bout whose hit, card and protest say who was on the piste (0297), its line-ups (0296) and its
 * declared orders (0301), exported and restored: each names the copy's own Slot. In both scopes, since
 * `team_slots` is carried in both. No guard asks for the line-ups or the orders (their tables name no
 * Event, Tournament or phase): this test is what holds them in the archive.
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
  // The PIN tablet of the piste (`staff-1`) recorded the clock press, a hit, the card, the protest
  // and the line-ups.
  match_events: [
    {
      id: 'me-1',
      match_id: 'm-1',
      client_uuid: 'cu-me-1',
      staff_account_id: 'staff-1',
      sequence: 1,
      type: 'start',
    },
  ],
  exchanges: [
    {
      id: 'ex-1',
      match_id: 'm-1',
      client_uuid: 'cu-ex-1',
      staff_account_id: 'staff-1',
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
      staff_account_id: 'staff-1',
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
      staff_account_id: 'staff-1',
      tournament_id: 't-1',
      team_id: 'tm-paris',
      sequence: 2,
      team_slot_id: 'ts-paul',
      position: 2,
    },
  ],
  match_lineups: [
    // The turn before a reset of the bout, which voids it.
    lineup('li-0', 'tm-lyon', 'ts-anna', 1, { voided: true, voided_reason: 'reset' }),
    lineup('li-1', 'tm-lyon', 'ts-anna', 1),
    lineup('li-2', 'tm-paris', 'ts-paul', 2),
    lineup('li-3', 'tm-lyon', null, 3, { turn: 2, duel: 2 }),
    lineup('li-9', 'tm-lyon', 'ts-anna', 1, { match_id: 'm-of-another-event' }),
  ],
  match_orders: pair('cu-pair-1', 'm-1'),
};

/**
 * A declared pair (0301) of one bout: Lyon's order 3, 1, 2 and Paris's 2, 3, 1. Every row of a pair
 * carries the pair's one `client_uuid`. Anna (Lyon's number 1) and Paul (Paris's number 2) are named;
 * the other numbers name no row.
 */
function pair(client_uuid: string, match_id: string) {
  const named: Record<string, string> = { 'tm-lyon/1': 'ts-anna', 'tm-paris/2': 'ts-paul' };
  const orders = [
    ['tm-lyon', [3, 1, 2]],
    ['tm-paris', [2, 3, 1]],
  ] as const;
  return orders.flatMap(([team_id, numbers]) =>
    numbers.map((position, index) => ({
      id: `mo-${client_uuid}-${team_id}-${index + 1}`,
      client_uuid,
      match_id,
      team_id,
      place: index + 1,
      position,
      team_slot_id: named[`${team_id}/${position}`] ?? null,
      recorded_at: '2026-12-01T09:58:00+00:00',
      by_user_id: 'user-claire',
      staff_account_id: 'staff-1',
      voided: false,
      voided_reason: null,
    })),
  );
}

function lineup(
  id: string,
  team_id: string,
  team_slot_id: string | null,
  position: number,
  over = {},
) {
  return {
    id,
    client_uuid: `cu-${id}`,
    match_id: 'm-1',
    team_id,
    turn: 1,
    position,
    team_slot_id,
    occurred_at: '2026-12-01T10:00:00+00:00',
    recorded_at: '2026-12-01T10:00:02+00:00',
    by_user_id: 'user-claire',
    staff_account_id: 'staff-1',
    voided: false,
    voided_reason: null,
    ...over,
  };
}

type Service = ReturnType<typeof makeService>['service'];

const SCOPES = [
  {
    scope: 'event',
    generate: (service: Service, include: 'scoring' | 'structure' = 'scoring') =>
      service.generateEventArchive('event-1', 'user-1', { include }),
    target: { targetOrganizationId: 'org-1' },
  },
  {
    scope: 'tournament',
    generate: (service: Service, include: 'scoring' | 'structure' = 'scoring') =>
      service.generateTournamentArchive('t-1', 'user-1', { include }),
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
      'This archive refers to 5 record(s) it does not contain, so it cannot be restored: exchanges.blue_team_slot_id ts-paul, exchanges.blue_team_slot_id ts-paul, match_protests.team_slot_id ts-paul, match_lineups.team_slot_id ts-paul, match_orders.team_slot_id ts-paul.',
    );
    expect(inserted).toEqual({});
  });
});

describe.each(SCOPES)('the line-ups of an archive ($scope scope)', ({ generate, target }) => {
  it("are the copy's own: its bout, its teams, its Slots, the voided one still voided", async () => {
    const { service, inserted } = makeService(structuredClone(ROWS));
    await restore(service, await generate(service), target);

    const idOf = (table: string, column: string, value: unknown) =>
      inserted[table]?.find((row) => row[column] === value)?.['id'];
    const bout = inserted.matches?.[0]?.['id'];
    const [lyon, paris] = [idOf('teams', 'slug', 'lyon'), idOf('teams', 'slug', 'paris')];
    const [anna, paul] = [idOf('team_slots', 'position', 1), idOf('team_slots', 'position', 2)];
    const minted = [bout, lyon, paris, anna, paul];
    expect(minted.map((id) => typeof id)).toEqual(Array(5).fill('string'));
    for (const id of ['m-1', 'tm-lyon', 'tm-paris', 'ts-anna', 'ts-paul'])
      expect(minted).not.toContain(id);

    const kept = {
      match_id: bout,
      turn: 1,
      occurred_at: '2026-12-01T10:00:00+00:00',
      // When the server took it: the copy keeps the time of the source, as a hit keeps its own.
      recorded_at: '2026-12-01T10:00:02+00:00',
      // Who recorded it is no row of the archive: an account outlives the Event, a PIN tablet does
      // not (ruling 1274).
      by_user_id: 'user-claire',
      staff_account_id: null,
      voided: false,
      voided_reason: null,
    };
    const voided = { voided: true, voided_reason: 'reset' };
    expect(inserted.match_lineups).toEqual(
      [
        { ...kept, team_id: lyon, team_slot_id: anna, position: 1, ...voided },
        { ...kept, team_id: lyon, team_slot_id: anna, position: 1 },
        { ...kept, team_id: paris, team_slot_id: paul, position: 2 },
        { ...kept, team_id: lyon, team_slot_id: null, position: 3, turn: 2, duel: 2 },
      ].map((row) => expect.objectContaining(row)),
    );

    for (const column of ['id', 'client_uuid']) {
      const ids = inserted.match_lineups!.map((row) => row[column]);
      expect(new Set(ids).size).toBe(4);
      const sources = ROWS.match_lineups.map((row) => row[column as 'id']);
      expect(ids.filter((id) => sources.includes(id as string))).toEqual([]);
    }
  });

  it('are not in a structure-only archive', async () => {
    const { service, inserted } = makeService(structuredClone(ROWS));
    const archive = await generate(service, 'structure');
    expect(archive.data.matchLineups).toEqual([]);
    await restore(service, archive, target);
    expect(inserted.team_slots).toHaveLength(2);
    expect(inserted).not.toHaveProperty('match_lineups');
  });
});

/**
 * A pair is one `client_uuid` on all its rows (0301), so the copy's pair gets one new value. One value
 * per row would make six pairs of one pair; the source's value would name the source's pair.
 */
describe.each(SCOPES)(
  'the declared orders of an archive ($scope scope)',
  ({ generate, target }) => {
    it("are the copy's own: its bout, its teams, its Slots, one new id for the pair", async () => {
      const { service, inserted } = makeService(structuredClone(ROWS));
      await restore(service, await generate(service), target);

      const idOf = (table: string, column: string, value: unknown) =>
        inserted[table]?.find((row) => row[column] === value)?.['id'];
      const bout = inserted.matches?.[0]?.['id'];
      const [lyon, paris] = [idOf('teams', 'slug', 'lyon'), idOf('teams', 'slug', 'paris')];
      const [anna, paul] = [idOf('team_slots', 'position', 1), idOf('team_slots', 'position', 2)];
      const kept = {
        match_id: bout,
        recorded_at: '2026-12-01T09:58:00+00:00',
        by_user_id: 'user-claire',
        staff_account_id: null,
        voided: false,
        voided_reason: null,
      };
      expect(inserted.match_orders).toEqual(
        [
          { team_id: lyon, place: 1, position: 3, team_slot_id: null },
          { team_id: lyon, place: 2, position: 1, team_slot_id: anna },
          { team_id: lyon, place: 3, position: 2, team_slot_id: null },
          { team_id: paris, place: 1, position: 2, team_slot_id: paul },
          { team_id: paris, place: 2, position: 3, team_slot_id: null },
          { team_id: paris, place: 3, position: 1, team_slot_id: null },
        ].map((row) => expect.objectContaining({ ...kept, ...row })),
      );

      const pairIds = [...new Set(inserted.match_orders!.map((row) => row['client_uuid']))];
      expect(pairIds).toHaveLength(1);
      expect(typeof pairIds[0]).toBe('string');
      expect(pairIds[0]).not.toBe('cu-pair-1');
    });

    it('keep one id per pair: the pairs of two bouts restore with two', async () => {
      const rows = structuredClone(ROWS);
      rows.matches.push({ ...rows.matches[0]!, id: 'm-2' });
      rows.match_orders.push(...pair('cu-pair-2', 'm-2'));
      const { service, inserted } = makeService(rows);
      await restore(service, await generate(service), target);

      const byBout = new Map<unknown, Set<unknown>>();
      for (const row of inserted.match_orders ?? []) {
        const ids = byBout.get(row['match_id']) ?? new Set();
        byBout.set(row['match_id'], ids.add(row['client_uuid']));
      }
      expect([...byBout.values()].map((ids) => ids.size)).toEqual([1, 1]);
      const pairIds = [...byBout.values()].flatMap((ids) => [...ids]);
      expect(new Set(pairIds).size).toBe(2);
      expect(pairIds.filter((id) => ['cu-pair-1', 'cu-pair-2'].includes(id as string))).toEqual([]);
    });

    it('get a new id at each restore: one archive restored twice gives two pairs', async () => {
      const { service, inserted } = makeService(structuredClone(ROWS));
      const archive = await generate(service);
      await restore(service, archive, target);
      await restore(service, archive, target);
      expect(new Set(inserted.match_orders!.map((row) => row['client_uuid'])).size).toBe(2);
    });

    it('are not in a structure-only archive', async () => {
      const { service, inserted } = makeService(structuredClone(ROWS));
      const archive = await generate(service, 'structure');
      expect(archive.data.matchOrders).toEqual([]);
      await restore(service, archive, target);
      expect(inserted).not.toHaveProperty('match_orders');
    });
  },
);

/**
 * Ruling 1274. The PIN tablets of an Event go with it. A copy that named one would be refused on
 * another server, or once its source Event is deleted (23503). The file keeps the tablet, so a file
 * downloaded before the ruling restores too: the restore empties it.
 */
describe.each(SCOPES)('the PIN tablet of an archive ($scope scope)', ({ generate, target }) => {
  it.each([
    'match_events',
    'exchanges',
    'match_penalties',
    'match_protests',
    'match_lineups',
    'match_orders',
  ])('is in the file and not in the copy: %s', async (table) => {
    const { service, inserted } = makeService(structuredClone(ROWS));
    const archive = await generate(service);
    const key = TABLE_TO_ARCHIVE_KEY[table as keyof typeof TABLE_TO_ARCHIVE_KEY];
    expect(archive.data[key]?.[0]?.['staff_account_id']).toBe('staff-1');

    await restore(service, archive, target);
    const copy = inserted[table] ?? [];
    expect(copy.length).toBeGreaterThan(0);
    expect(copy.map((row) => row['staff_account_id'])).toEqual(copy.map(() => null));
  });
});
