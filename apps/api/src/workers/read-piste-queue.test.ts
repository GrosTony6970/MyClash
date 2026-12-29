/** What the queue of a piste is read from: its bouts, that day, in Tournaments whose alerts ring. */
import { describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../common/testing/supabase-chain';
import { at, boutRow, PUBLIC } from './alert-at-piste.fixtures';
import { readBoutAtPiste, readPisteQueue } from './read-piste-queue';

const PISTE = { id: 'piste-2', name: 'Piste 2', zone: 'Europe/Paris' };
const seeded = (...rows: SupabaseRow[]) => mockSupabase({ matches: { rows } });
const broken = () => mockSupabase({ matches: { error: { message: 'timeout' } } });
const inTournament = (tournaments: object) => ({ phases: { config_json: {}, tournaments } });

describe('the bout and its piste', () => {
  it('reads the bout, its piste by the name the organiser gave it, and the zone of the Event', async () => {
    const db = seeded(boutRow('m4', '11:00'));

    const found = await readBoutAtPiste(db.service as never, 'm4');

    expect(found?.piste).toEqual(PISTE);
    expect(found?.bout).toMatchObject({ id: 'm4', status: 'scheduled', scheduled_at: at('11:00') });
    // The double ignores the projection: a column left out would read as null for ever.
    expect(selectsFor(db.from, 'matches')).toEqual([
      'id, status, scheduled_at, started_at, match_number_label, red_registration_id, blue_registration_id, ended_at, end_reason, ' +
        'lice_id, lices(name,events(timezone)), ' +
        'phases(config_json,tournaments(weapon,name)),pools(sort_order),bracket_slots(round),swiss_rounds(round_number)',
    ]);
    expect(filtersFor(db.from, 'matches', 'eq')).toEqual([['id', 'm4']]);
  });

  it('says no piste when the bout is on none, and nothing when the bout is gone', async () => {
    const db = seeded(boutRow('m4', '11:00', { lice_id: null, lices: null }));
    expect(await readBoutAtPiste(db.service as never, 'm4')).toMatchObject({ piste: null });
    expect(await readBoutAtPiste(db.service as never, 'm5')).toBeNull();
  });

  it('a read that fails throws', async () => {
    await expect(readBoutAtPiste(broken().service as never, 'm4')).rejects.toThrow(
      'alert bout at its piste read failed: no code',
    );
  });
});

describe('the queue of a piste', () => {
  const idsOf = async (rows: SupabaseRow[], piste = PISTE, when = at('11:00')) =>
    (await readPisteQueue(seeded(...rows).service as never, piste, when)).map((bout) => bout.id);

  // From 06:00 to 06:00 on the clock of the Event (ruling 154).
  it('asks for the bouts of the piste, that day by the clock of the Event, voided ones left out', async () => {
    const db = seeded(boutRow('m4', '11:00'));

    await readPisteQueue(db.service as never, PISTE, at('11:00'));

    expect(selectsFor(db.from, 'matches')).toEqual([
      'id, status, scheduled_at, started_at, match_number_label, red_registration_id, blue_registration_id, ended_at, end_reason, ' +
        'phases(config_json,tournaments(weapon,name,status,events(status))), ' +
        'pools(sort_order),bracket_slots(round),swiss_rounds(round_number)',
    ]);
    expect(filtersFor(db.from, 'matches', 'eq')).toEqual([['lice_id', 'piste-2']]);
    expect(filtersFor(db.from, 'matches', 'neq')).toEqual([['status', 'voided']]);
    expect(filtersFor(db.from, 'matches', 'gte')).toEqual([
      ['scheduled_at', '2026-05-02T04:00:00.000Z'],
    ]);
    expect(filtersFor(db.from, 'matches', 'lt')).toEqual([
      ['scheduled_at', '2026-05-03T04:00:00.000Z'],
    ]);
  });

  it('gives them in the order they are fought', async () => {
    expect(
      await idsOf([boutRow('m10', '11:00'), boutRow('m2', '11:00'), boutRow('m3', '10:00')]),
    ).toEqual(['m3', 'm2', 'm10']);
  });

  it.each<[string, SupabaseRow]>([
    ['one left unplayed the evening before', { scheduled_at: '2026-05-02T03:59:00.000Z' }],
    ['one of the next day', { scheduled_at: '2026-05-03T04:00:00.000Z' }],
    ['one on another piste', { lice_id: 'piste-3' }],
    ['a voided one', { status: 'voided' }],
    ['one of a draft Tournament', inTournament({ ...PUBLIC, status: 'draft' })],
    // The organiser closed the morning's Tournament with bouts left: nobody will fight them.
    ['one that waits in a completed Tournament', inTournament({ ...PUBLIC, status: 'completed' })],
    ['one of a draft Event', inTournament({ ...PUBLIC, events: { status: 'draft' } })],
  ])('leaves out %s', async (_, row) => {
    expect(await idsOf([boutRow('m1', '10:30', row), boutRow('m4', '11:00')])).toEqual(['m4']);
  });

  it('keeps a bout fought in a Tournament that is completed since', async () => {
    const done = { status: 'completed', ...inTournament({ ...PUBLIC, status: 'completed' }) };
    expect(await idsOf([boutRow('m1', '10:30', done), boutRow('m4', '11:00')])).toEqual([
      'm1',
      'm4',
    ]);
  });

  it('keeps the evening of a New York Event in its own day', async () => {
    const evening = boutRow('m1', null, { scheduled_at: '2026-05-03T01:30:00.000Z' }); // 21:30 there
    const newYork = { ...PISTE, zone: 'America/New_York' };
    expect(await idsOf([evening], newYork, '2026-05-02T14:00:00.000Z')).toEqual(['m1']);
    // Asked at 21:00 there, which is the next day in London: the morning's bout is still of the day.
    const morning = boutRow('m2', null, { scheduled_at: '2026-05-02T14:00:00.000Z' });
    expect(await idsOf([morning], newYork, '2026-05-03T01:00:00.000Z')).toEqual(['m2']);
  });

  // The final at 23:50 and the bronze bout at 00:05, asked for at either one; the morning is another day.
  it.each([
    [
      'in Paris',
      'Europe/Paris',
      '2026-05-02T21:50:00Z',
      '2026-05-02T22:05:00Z',
      '2026-05-03T07:00:00Z',
    ],
    [
      'in New York',
      'America/New_York',
      '2026-05-03T03:50:00Z',
      '2026-05-03T04:05:00Z',
      '2026-05-03T13:00:00Z',
    ],
    // The clocks go back at 03:00, and forward at 02:00: the evening has 25 hours, and 23.
    [
      'on the night of the winter time',
      'Europe/Paris',
      '2026-10-24T21:50:00Z',
      '2026-10-24T22:05:00Z',
      '2026-10-25T05:00:00Z',
    ],
    [
      'on the night of the summer time',
      'Europe/Paris',
      '2026-03-28T22:50:00Z',
      '2026-03-28T23:05:00Z',
      '2026-03-29T04:00:00Z',
    ],
  ])(
    'keeps a bout planned after midnight with the final before it, %s',
    async (_, zone, final, bronze, morning) => {
      const rows = Object.entries({ m1: final, m2: bronze, m3: morning }).map(
        ([id, scheduled_at]) =>
          boutRow(id, null, { scheduled_at: new Date(scheduled_at).toISOString() }),
      );
      expect(await idsOf(rows, { ...PISTE, zone }, final)).toEqual(['m1', 'm2']);
      expect(await idsOf(rows, { ...PISTE, zone }, bronze)).toEqual(['m1', 'm2']);
      expect(await idsOf(rows, { ...PISTE, zone }, morning)).toEqual(['m3']);
    },
  );

  it('a read that fails throws: it is not a piste on time', async () => {
    await expect(readPisteQueue(broken().service as never, PISTE, at('11:00'))).rejects.toThrow(
      'queue of piste piste-2 read failed: no code',
    );
  });
});
