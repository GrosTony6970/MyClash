import { describe, expect, it } from 'vitest';
import { problemOf } from '../../common/api-exception.filter';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { ArmouryService } from './armoury.service';
import { BOUT, CALL, LYON, PRESS, T } from './armoury.fixtures';
import { CALL_SELECT, LINK_SELECT, ROLL_SELECT, WEAPON_SELECT } from './armoury-reads';

/**
 * The Armoury's presses against the Supabase double (armoury plan, Task 3.3). The double ignores
 * the `.rpc()` arguments and the select columns: each test asserts them itself. Three bouts of
 * teams of 3 (18 Fighters) on a stock of a longsword and a rapier.
 */
const STOCK = [
  { name: 'Longsword', count: 1 },
  { name: 'Rapier', count: 1 },
];
const bout = (n: number) => `00000000-0000-4000-8000-0000000000b${n}`;
const team = (n: number) => `00000000-0000-4000-8000-0000000000e${n}`;
const BOUTS = [1, 2, 3].map((n) => ({ match: bout(n), red: team(2 * n - 1), blue: team(2 * n) }));

type Row = Record<string, unknown>;

function harness(
  rpcAnswer: (args: Row, rolls: Row[]) => Row[] | { code: string; message: string },
  held: { rolls?: Row[]; weapons?: Row[] } = {},
) {
  const rolls: Row[] = [...(held.rolls ?? [])];
  let seq = rolls.length;
  const db = mockSupabase(
    {
      tournaments: { rows: [{ id: T, armoury: STOCK }] },
      armoury_calls: { rows: [{ id: CALL, tournament_id: T, started_at: 'now', closed_at: null }] },
      armoury_call_matches: {
        rows: BOUTS.map((b, i) => ({
          call_id: CALL,
          match_id: b.match,
          replaced: false,
          matches: { red_team_id: b.red, blue_team_id: b.blue, match_number_label: `M${i}` },
        })),
      },
      armoury_rolls: { rows: rolls },
      match_weapons: { rows: held.weapons ?? [] },
      teams: {
        rows: BOUTS.flatMap((b) => [b.red, b.blue]).map((id) => ({
          id,
          tournament_id: T,
          name: id.slice(-2),
          slug: id,
          size: 3,
          seed: null,
          color: null,
          logo_url: null,
          out_status: null,
          team_slots: [],
        })),
      },
    },
    {
      armoury_roll: (args) => {
        const answer = rpcAnswer(args, rolls);
        if (!Array.isArray(answer)) return { data: null, error: answer };
        for (const row of answer) rolls.push({ id: `r${(seq += 1)}`, seq, call_id: CALL, ...row });
        return { data: answer, error: null };
      },
    },
  );
  const svc = new ArmouryService({ service: db.service } as never);
  const rollCalls = () =>
    db.rpc.mock.calls.filter(([name]) => name === 'armoury_roll').map(([, args]) => args as Row);
  return { db, svc, rollCalls };
}

/** Writes an initiative row per seat sent, with the face `faceOf` gives it. */
const initiative = (faceOf: (seat: Row, i: number) => number) => (args: Row) =>
  (args['p_seats'] as Row[]).map((s, i) => ({
    match_id: s['matchId'],
    team_id: s['teamId'],
    number: s['number'],
    kind: 'initiative',
    fixes_seq: null,
    face: faceOf(s, i),
    faces: 20,
    weapon: null,
    typed: false,
  }));

const body = (action: Row) => ({ clientUuid: PRESS, seen: 0, action }) as never;

describe('"Roll for everyone", initiative', () => {
  it('rolls the 18 Fighters in one press, then the tied pair again, then stops', async () => {
    let call = 0;
    const { svc, rollCalls } = harness((args) => {
      call += 1;
      // First press: every face differs but two: the 4th and 5th Fighters (Dijon 1 and 2) share 17.
      if (call === 1) return initiative((_, i) => (i === 4 ? 17 : 20 - i))(args);
      return initiative((_, i) => 10 + i)(args);
    });
    await svc.press(T, CALL, body({ kind: 'initiative', seats: 'all' }), 'u1');
    const calls = rollCalls();
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      p_call_id: CALL,
      p_client_uuid: PRESS,
      p_seen: 0,
      p_kind: 'initiative',
      p_types: 2,
      p_by_user_id: 'u1',
    });
    const first = calls[0]!['p_seats'] as Row[];
    expect(first).toHaveLength(18);
    expect(first.every((s) => (s['faces'] as number[]).length === 1)).toBe(true);
    const second = calls[1]!['p_seats'] as Row[];
    expect(second.map((s) => [s['teamId'], s['number']])).toEqual([
      [team(2), 1],
      [team(2), 2],
    ]);
    expect(calls[1]).toMatchObject({ p_seen: 18 });
    expect(calls[1]!['p_client_uuid']).not.toBe(PRESS);
  });
});

describe('"Roll for everyone", weapons', () => {
  it('sends every Fighter with no weapon, in queue order, 200 faces each on the stock', async () => {
    // Bout 2's red number 3 rolled 19, the top of the queue; bout 1's red number 1 holds a rapier.
    const top = { call_id: CALL, id: 'r1', seq: 1, match_id: bout(2), team_id: team(3), number: 3 };
    const { svc, rollCalls } = harness(() => [], {
      rolls: [
        {
          ...top,
          kind: 'initiative',
          fixes_seq: null,
          face: 19,
          faces: 20,
          weapon: null,
          typed: false,
        },
      ],
      weapons: [
        {
          id: 'w1',
          match_id: bout(1),
          team_id: team(1),
          number: 1,
          weapon: 'Rapier',
          voided: false,
        },
        // A weapon replaced since: she holds none, and rolls (read without `voided`: 16 seats).
        {
          id: 'w2',
          match_id: bout(1),
          team_id: team(1),
          number: 2,
          weapon: 'Sabre',
          voided: true,
        },
      ],
    });
    await svc.press(
      T,
      CALL,
      { clientUuid: PRESS, seen: 1, action: { kind: 'weapon', seats: 'all' } } as never,
      'u1',
    );
    const [args] = rollCalls();
    expect(args).toMatchObject({ p_kind: 'weapon', p_types: 2, p_client_uuid: PRESS, p_seen: 1 });
    const seats = args!['p_seats'] as Row[];
    expect(seats).toHaveLength(17);
    for (const s of seats) {
      const faces = s['faces'] as number[];
      expect(faces).toHaveLength(200);
      expect(faces.every((f) => f === 1 || f === 2)).toBe(true);
    }
    expect(seats.slice(0, 2)).toEqual([
      expect.objectContaining({ matchId: bout(2), teamId: team(3), number: 3 }),
      expect.objectContaining({ matchId: bout(1), teamId: team(1), number: 2 }),
    ]);
  });

  it('rolls once more when the faces gave no weapon, then answers a 503', async () => {
    const spent = { code: '23514', message: 'armoury_faces_spent: the faces sent gave no weapon' };
    const { svc, rollCalls } = harness(() => spent);
    const refused = await svc.press(T, CALL, body({ kind: 'weapon', seats: 'all' }), 'u1').then(
      () => null,
      (e: unknown) => e,
    );
    expect(rollCalls()).toHaveLength(2);
    expect(problemOf(refused)).toMatchObject({ statusCode: 503, code: 'armoury_faces_spent' });
  });
});

describe('one Fighter', () => {
  const ref = { matchId: BOUT, teamId: LYON, number: 1 };
  const anna = { matchId: bout(1), teamId: team(1), number: 1 };

  it('a weapon press answered with no row for her is a 409 armoury_rack_empty', async () => {
    const { svc } = harness(() => []);
    const refused = await svc.press(T, CALL, body({ kind: 'weapon', seats: [anna] }), 'u1').then(
      () => null,
      (e: unknown) => e,
    );
    expect(problemOf(refused)).toMatchObject({ statusCode: 409, code: 'armoury_rack_empty' });
  });

  it('a fix is one initiative_fix with its face and the roll it fixes', async () => {
    const { svc, rollCalls } = harness(() => []);
    await svc.press(T, CALL, body({ kind: 'fix-initiative', seat: anna, seq: 4, face: 17 }), 'u1');
    expect(rollCalls()[0]).toMatchObject({
      p_kind: 'initiative_fix',
      p_seats: [{ ...anna, face: 17, fixesSeq: 4 }],
    });
  });

  it('a call of another Tournament is a 404, and nothing is pressed', async () => {
    const { svc, db } = harness(() => []);
    const other = '00000000-0000-4000-8000-0000000000a9';
    const refused = await svc
      .press(other, CALL, body({ kind: 'typed-initiative', seat: ref, face: 3 }), 'u1')
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(problemOf(refused)).toMatchObject({ statusCode: 404, code: 'armoury_call_not_found' });
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe('the reads', () => {
  it('names their columns', async () => {
    const { svc, db } = harness(() => []);
    await svc.callView(T, CALL);
    expect(selectsFor(db.from, 'armoury_calls')).toEqual([CALL_SELECT]);
    expect(selectsFor(db.from, 'armoury_call_matches')).toEqual([LINK_SELECT]);
    expect(selectsFor(db.from, 'armoury_rolls')).toEqual([ROLL_SELECT]);
    expect(selectsFor(db.from, 'match_weapons')).toEqual([WEAPON_SELECT]);
    expect(CALL_SELECT).toBe('id, tournament_id, started_at, closed_at');
    expect(LINK_SELECT).toBe(
      'match_id, replaced, matches(red_team_id, blue_team_id, match_number_label)',
    );
    expect(ROLL_SELECT).toBe(
      'id, seq, match_id, team_id, number, kind, fixes_seq, face, faces, weapon, typed',
    );
    expect(WEAPON_SELECT).toBe('id, match_id, team_id, number, weapon');
  });
});
