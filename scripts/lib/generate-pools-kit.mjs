/**
 * What the cases of `generate_pools` (migrations 0348, 0352) share: the call, the Pools it is sent, and what
 * stands in a Tournament before and after. For `generate-pools-probe.mjs`, which runs the cases, and
 * `generate-pools-race.mjs`, the races.
 *
 * The Tournament is `drawWorld`'s: round 1 is Pools 1 to 4, its one bout (Ann v Ben) completed; round 2
 * is prepared, Pool 5 with one bout.
 */
import { randomUUID } from 'node:crypto';

import { USER } from './lineup-write-kit.mjs';

/** Pool `number` (from 1) of `members`, one bout between each two neighbours, as the API sends one. */
export const pool = (number, members) => ({
  name: `Pool ${number}`,
  sortOrder: number - 1,
  members,
  bouts: members.slice(1).map((blue, i) => ({
    label: `L1-P${number}-M${i + 1}`,
    red: members[i],
    blue,
  })),
});

export const CONFIG = { poolCount: 2, costReport: null };

/**
 * The call as the API makes it; `replaces` is the phase it replaces, `discard` the count confirmed,
 * `phase` the id of the new one, `actor` who pressed.
 */
export const generate = async (
  q,
  w,
  pools,
  { replaces = null, discard = 0, lice = null, phase = randomUUID(), actor = null } = {},
) =>
  (
    await q`SELECT public.generate_pools(${w.id}, ${replaces}, ${discard}, ${w.copy}, ${lice},
                                         ${q.json(CONFIG)}, ${q.json(pools)},
                                         ${phase}, ${actor}) AS out`
  )[0].out;

/** Ann and Ben in Pool 1, Cleo and Dan in Pool 2. */
export const twoPools = ({ reg }) => [pool(1, [reg.ann, reg.ben]), pool(2, [reg.cleo, reg.dan])];

/** A correction request waiting on a hit of round 1's fought bout. */
export async function waitingRequest(q, w, event) {
  const [{ bout }] = await q`SELECT id AS bout FROM matches WHERE phase_id = ${w.r1} LIMIT 1`;
  const [{ hit }] =
    await q`INSERT INTO exchanges (client_uuid, match_id, sequence, type, occurred_at)
            VALUES (gen_random_uuid(), ${bout}, 1, 'no_exchange', now()) RETURNING id AS hit`;
  await q`INSERT INTO exchange_edit_requests
                 (event_id, match_id, exchange_id, requested_by_user_id, request_type, reason)
          VALUES (${event}, ${bout}, ${hit}, ${USER}, 'void_exchange', 'Wrong side')`;
}

/**
 * Every row of the Tournament's Pool phases, and its history lines (one of a phase that went names the
 * Tournament, one of a draw its phase), in one text: equal before and after when nothing changed.
 */
export async function standing(q, w) {
  const [{ rows }] = await q`
    SELECT jsonb_build_object(
      'phases', (SELECT jsonb_agg(to_jsonb(ph) ORDER BY ph.id) FROM phases ph
                  WHERE ph.tournament_id = ${w.id}),
      'pools', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM pools p
                  JOIN phases ph ON ph.id = p.phase_id WHERE ph.tournament_id = ${w.id}),
      'seats', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM pool_members s
                  JOIN pools p ON p.id = s.pool_id JOIN phases ph ON ph.id = p.phase_id
                 WHERE ph.tournament_id = ${w.id}),
      'bouts', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM matches m
                  JOIN phases ph ON ph.id = m.phase_id WHERE ph.tournament_id = ${w.id}),
      'requests', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM exchange_edit_requests r
                     JOIN matches m ON m.id = r.match_id JOIN phases ph ON ph.id = m.phase_id
                    WHERE ph.tournament_id = ${w.id}),
      'lines', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM audit_log a
                 WHERE a.payload_json ->> 'tournamentId' = ${w.id}
                    OR a.entity_id IN (SELECT ph.id::text FROM phases ph
                                        WHERE ph.tournament_id = ${w.id})))::text AS rows`;
  return rows;
}

/** The Tournament's Pools, by number: round, name, and its bouts' labels. */
export const layout = async (q, w) =>
  (
    await q`SELECT ph.round, p.name,
                   coalesce(string_agg(m.match_number_label, ',' ORDER BY m.match_number_label), '')
                     AS labels
              FROM pools p JOIN phases ph ON ph.id = p.phase_id
              LEFT JOIN matches m ON m.pool_id = p.id
             WHERE ph.tournament_id = ${w.id}
             GROUP BY ph.round, p.sort_order, p.name ORDER BY p.sort_order`
  ).map((row) => `${row.round} ${row.name}: ${row.labels}`);
