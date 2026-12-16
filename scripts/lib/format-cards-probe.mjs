/**
 * A phase must be in its Tournament's format, and a format keeps the phases that exist (migration
 * 0322, S3). Run by the cascade probe (`db-cascade-probe.mjs`) on its disposable replay.
 *
 * The cards come from `packages/types/src/format-cards.fixture.json`, which a test of
 * `@myclash/types` pins to `FORMAT_CARDS` and `phaseTypesOf`: so the SQL list of a format's phase
 * types (`format_phase_types`) is pinned to the TypeScript owner, card by card.
 *
 * Each case makes its own Tournament under the seed's Event, as the service role, rolled back:
 *   - per card (6): each of its phase types is taken, every other type is refused by name;
 *   - a Tournament with no format takes Pools and a single elimination, and no Swiss or double;
 *   - a format that drops the type of a phase that exists is refused; with no such phase, taken;
 *   - a team Tournament stores no Swiss start and no double elimination (`tournaments_team_format`);
 *   - the shape: an unknown start, and two rounds of Swiss, are refused (`tournaments_format_shape`).
 */
import { readFileSync } from 'node:fs';
import { rolledBack } from './lineup-write-kit.mjs';

const CARDS = JSON.parse(
  readFileSync(
    new URL('../../packages/types/src/format-cards.fixture.json', import.meta.url),
    'utf8',
  ),
);
const TYPES = ['pool', 'swiss', 'single_elim', 'double_elim'];

/** A new Tournament of `kind` with `format` (null: none); its id. */
async function tournament(q, event, slug, format, kind = 'individual') {
  const [{ id }] =
    await q`INSERT INTO tournaments (event_id, slug, name, status, entrant_kind, format_json)
            VALUES (${event}, ${slug}, ${slug}, 'draft', ${kind}, ${format === null ? null : q.json(format)})
            RETURNING id`;
  return id;
}

/** The name a write is refused by (the message's prefix, or the constraint), or null when taken. */
async function refusedBy(q, write) {
  return q
    .savepoint((sp) => write(sp))
    .then(
      () => null,
      (e) => e.constraint_name ?? String(e.message).split(':')[0],
    );
}

const phase = (q, id, type) => q`INSERT INTO phases (tournament_id, type) VALUES (${id}, ${type})`;

/** What each type answers on a Tournament of `format`: { type: refusal or null }. */
async function answers(q, event, slug, format) {
  const id = await tournament(q, event, slug, format);
  const out = {};
  for (const type of TYPES) out[type] = await refusedBy(q, (sp) => phase(sp, id, type));
  return out;
}

/**
 * What each type answers: null for a type the format runs, else the name it is refused by — 0322's
 * `phase_not_in_format`, but 0313's `swiss_with_pool_rounds` for Swiss beside several rounds, which
 * the trigger checks first.
 */
const expected = (types, rounds = 1) =>
  Object.fromEntries(
    TYPES.map((t) => [
      t,
      types.includes(t)
        ? null
        : t === 'swiss' && rounds > 1
          ? 'swiss_with_pool_rounds'
          : 'phase_not_in_format',
    ]),
  );

const same = (found, wanted) => JSON.stringify(found) === JSON.stringify(wanted);

/** One check per card. */
async function cards({ watch, check, event }) {
  for (const card of CARDS) {
    const found = await rolledBack(watch, (tx) =>
      answers(tx, event, `card-${card.id}`, card.format),
    );
    check(
      `the card ${card.id} takes ${card.phaseTypes.join(' and ')}, and refuses every other phase`,
      same(found.value, expected(card.phaseTypes, card.format.poolRounds)),
      JSON.stringify(found.value ?? found.error?.message),
    );
  }
}

/** A Tournament with no format: Pools, then single elimination. One check. */
async function noFormat({ watch, check, event }) {
  const found = await rolledBack(watch, (tx) => answers(tx, event, 'card-none', null));
  check(
    'a Tournament with no format takes Pools and single elimination, no Swiss, no double',
    same(found.value, expected(['pool', 'single_elim'])),
    JSON.stringify(found.value ?? found.error?.message),
  );
}

const ONLY_POOLS = CARDS.find((c) => c.id === 'pools-only').format;
const POOLS_SINGLE = CARDS.find((c) => c.id === 'pools-single').format;

/** A format dropping a phase that exists, and the same with none. Two checks. */
async function dropped({ watch, check, event }) {
  const found = await rolledBack(watch, async (tx) => {
    const id = await tournament(tx, event, 'drop-bracket', POOLS_SINGLE);
    await phase(tx, id, 'single_elim');
    const withPhase = await refusedBy(
      tx,
      (sp) => sp`UPDATE tournaments SET format_json = ${sp.json(ONLY_POOLS)} WHERE id = ${id}`,
    );
    const bare = await tournament(tx, event, 'drop-nothing', POOLS_SINGLE);
    const withNone = await refusedBy(
      tx,
      (sp) => sp`UPDATE tournaments SET format_json = ${sp.json(ONLY_POOLS)} WHERE id = ${bare}`,
    );
    return { withPhase, withNone };
  });
  check(
    'a format that drops the bracket a Tournament has is refused (format_drops_phase)',
    found.value?.withPhase === 'format_drops_phase',
    JSON.stringify(found.value ?? found.error?.message),
  );
  check(
    'the same format on a Tournament with no bracket is taken',
    found.value !== undefined && found.value.withNone === null,
    JSON.stringify(found.value ?? found.error?.message),
  );
}

const card = (id) => CARDS.find((c) => c.id === id).format;

/** The team CHECK and the shape CHECK. Two checks. */
async function checks({ watch, check, event }) {
  const found = await rolledBack(watch, async (tx) => {
    const team = async (slug, format) =>
      refusedBy(tx, (sp) => tournament(sp, event, slug, format, 'team'));
    const individual = async (slug, format) =>
      refusedBy(tx, (sp) => tournament(sp, event, slug, format));
    const twoSwiss = { ...card('two-rounds-single'), start: 'swiss' };
    return {
      teamDouble: await team('team-double', card('pools-double')),
      teamSwiss: await team('team-swiss', card('swiss-single')),
      teamBracket: await team('team-bracket', card('bracket-only')),
      unknownStart: await individual('start-unknown', { ...card('pools-single'), start: 'triple' }),
      twoSwiss: await individual('two-swiss', twoSwiss),
    };
  });
  const v = found.value;
  check(
    'a team Tournament stores no double elimination and no Swiss start, and takes bracket only',
    v?.teamDouble === 'tournaments_team_format' &&
      v.teamSwiss === 'tournaments_team_format' &&
      v.teamBracket === null,
    JSON.stringify(v ?? found.error?.message),
  );
  check(
    'a format of an unknown start, or of two rounds of Swiss, is refused (tournaments_format_shape)',
    v?.unknownStart === 'tournaments_format_shape' && v.twoSwiss === 'tournaments_format_shape',
    JSON.stringify(v ?? found.error?.message),
  );
}

export async function formatCardsCases(conns) {
  await cards(conns);
  await noFormat(conns);
  await dropped(conns);
  await checks(conns);
}
