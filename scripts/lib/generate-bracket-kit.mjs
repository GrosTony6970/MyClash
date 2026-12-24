/**
 * What the cases of `generate_bracket` (migration 0351) share: a Tournament, the call, and what stands
 * in it before and after. For `generate-bracket-probe.mjs`, which runs the cases, and
 * `generate-bracket-race.mjs`, the races.
 *
 * The slots are `packages/db/fixtures/generate-bracket-slots.json`: three in a bracket of four (a bye, the
 * bronze match) and five in a double elimination (a play-in, the reset). The API's
 * `generate-bracket-write.test.ts` asserts that its pure function makes exactly them: a key renamed on one
 * side goes red on that side.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { USER } from './lineup-write-kit.mjs';

const fixture = fileURLToPath(
  new URL('../../packages/db/fixtures/generate-bracket-slots.json', import.meta.url),
);
export const { threeInABracketOfFour: SINGLE, fiveInDoubleElimination: DOUBLE } = JSON.parse(
  readFileSync(fixture, 'utf8'),
);

export const CONFIG = { bracketSize: 4, rounds: 2, autoAdvance: true };

export const same = (found, wanted) => JSON.stringify(found) === JSON.stringify(wanted);
export const sorted = (row) => Object.fromEntries(Object.entries(row).sort());

/** A Tournament of `event` whose format ends in `ending`, and the copy of its rules. */
export async function bracketWorld(
  q,
  event,
  slug,
  { kind = 'individual', ending = 'single_elim' } = {},
) {
  const format = { start: 'pools', poolRounds: 1, cuts: [], ranking: 'last-round', ending };
  const [{ id }] =
    await q`INSERT INTO tournaments (event_id, slug, name, status, entrant_kind, format_json)
            VALUES (${event}, ${slug}, ${slug}, 'draft', ${kind}, ${q.json(format)}) RETURNING id`;
  const [{ copy }] = await q`SELECT public.stamp_match_rules(${id}) AS copy`;
  return { id, copy, event, slug };
}

/** JSON's null, for `slots` or `config`: the driver sends `null` as SQL's, and `json(null)` too. */
export const JSON_NULL = Symbol('JSON null');
const jsonOf = (q, value) => {
  if (value === JSON_NULL) return q`'null'::jsonb`;
  return value === null ? null : q.json(value);
};

/**
 * The call as the API makes it; `replaces` is the phase it replaces, `discard` the count confirmed,
 * `phase` the id of the new one, `actor` who pressed.
 */
export const generate = async (
  q,
  w,
  {
    slots = SINGLE,
    type = 'single_elim',
    replaces = null,
    discard = 0,
    config = CONFIG,
    phase = randomUUID(),
    actor = null,
  } = {},
) =>
  (
    await q`SELECT public.generate_bracket(${w.id}, ${replaces}, ${discard}, ${type}, ${w.copy},
                                           ${jsonOf(q, config)}, ${jsonOf(q, slots)},
                                           ${phase}, ${actor}) AS out`
  )[0].out;

/** `bracketWorld` with the bracket of `SINGLE` in it; `old` is its phase, `bouts` its bouts by place. */
export async function drawnWorld(q, event, slug, more) {
  const w = await bracketWorld(q, event, slug, more);
  const old = randomUUID();
  await generate(q, w, { phase: old });
  const rows = await q`SELECT m.id FROM matches m JOIN bracket_slots s ON s.id = m.bracket_slot_id
                        WHERE m.phase_id = ${old} ORDER BY s.round, s.position`;
  return { ...w, old, bouts: rows.map((row) => row.id) };
}

/** Its first bout fought, on a piste, at 13:30, with a referee and a correction request on a hit of it. */
export async function fought(q, w) {
  const [bout] = w.bouts;
  const [{ lice }] = await q`INSERT INTO lices (event_id, name, sort_order)
                             VALUES (${w.event}, ${`Piste ${w.slug}`}, 0) RETURNING id AS lice`;
  await q`UPDATE matches SET status = 'completed', lice_id = ${lice}, red_score = 5,
                             scheduled_at = '2026-12-19T13:30:00Z' WHERE id = ${bout}`;
  await refereeOf(q, w, bout);
  const [{ hit }] =
    await q`INSERT INTO exchanges (client_uuid, match_id, sequence, type, occurred_at)
            VALUES (gen_random_uuid(), ${bout}, 1, 'no_exchange', now()) RETURNING id AS hit`;
  await q`INSERT INTO exchange_edit_requests
                 (event_id, match_id, exchange_id, requested_by_user_id, request_type, reason)
          VALUES (${w.event}, ${bout}, ${hit}, ${USER}, 'void_exchange', 'Wrong side')`;
}

/** A referee on `bout`: the duty and its person. */
export async function refereeOf(q, w, bout) {
  const [{ person }] =
    await q`INSERT INTO global_persons (slug, display_name, given_name, family_name)
            VALUES (${`ref-${w.slug}`}, 'Ref', 'Ref', ${w.slug}) RETURNING id AS person`;
  const [{ duty }] =
    await q`INSERT INTO referee_assignments (event_id, match_id, role, scope_type, person_id)
            VALUES (${w.event}, ${bout}, 'referee', 'match', ${person}) RETURNING id AS duty`;
  return { person, duty };
}

/**
 * Every row of the Tournament's phases, and its history lines, in one text: equal before and after when
 * nothing changed.
 */
export async function standing(q, w) {
  const [{ rows }] = await q`
    WITH ph AS (SELECT * FROM phases WHERE tournament_id = ${w.id}),
         m AS (SELECT * FROM matches WHERE phase_id IN (SELECT id FROM ph))
    SELECT jsonb_build_object(
      'phases', (SELECT jsonb_agg(to_jsonb(ph) ORDER BY ph.id) FROM ph),
      'slots', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM bracket_slots s
                 WHERE s.phase_id IN (SELECT id FROM ph)),
      'bouts', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM m),
      'referees', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM referee_assignments r
                    WHERE r.match_id IN (SELECT id FROM m)),
      'requests', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM exchange_edit_requests r
                    WHERE r.match_id IN (SELECT id FROM m)),
      'lines', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM audit_log a
                 WHERE a.payload_json ->> 'tournamentId' = ${w.id}))::text AS rows`;
  return rows;
}

/** From here to the rollback, the history takes no line of `action`. */
export async function refuseLines(q, action) {
  await q.unsafe('RESET ROLE');
  await q.unsafe(
    `ALTER TABLE audit_log ADD CONSTRAINT probe_no_line CHECK (action <> '${action}') NOT VALID`,
  );
  await q.unsafe('SET LOCAL ROLE service_role');
}

/** How many bracket phases the Tournament has. */
export const brackets = async (q, w) =>
  (
    await q`SELECT count(*)::int AS n FROM phases
             WHERE tournament_id = ${w.id} AND type IN ('single_elim', 'double_elim')`
  )[0].n;
