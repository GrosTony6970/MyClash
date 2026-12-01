/**
 * One live profile holds a HEMA Ratings number (operator ruling 1270, migration 0299): the index,
 * what a merge and its revert do with the number, and the clean-up the migration does on profiles
 * that share one. Each case is one scenario and one check.
 */
import { readFileSync } from 'node:fs';
import {
  P,
  U,
  id,
  lastMerge,
  merge,
  refusal,
  revert,
  scenarioCheck,
  snapshot,
} from './merge-probe-fixture.mjs';

const MIGRATION = new URL(
  '../../packages/db/migrations/0299_one_live_profile_per_hema_number.sql',
  import.meta.url,
);
const INDEX = 'global_persons_hema_ratings_id_live_idx';

const type = (q, profile, number) =>
  q`UPDATE global_persons SET hema_ratings_id = ${number} WHERE id = ${profile}`;

/** The numbers of these profiles, in this order. */
const numbers = async (q, ...profiles) => {
  const rows = await q`SELECT id, hema_ratings_id FROM global_persons WHERE id IN ${q(profiles)}`;
  return profiles.map((p) => rows.find((row) => row.id === p)?.hema_ratings_id);
};

/** The merge, its record holding each profile's number as the API's pictures do. Its id. */
const merged = async (q) => {
  const ids = [P.source, P.target];
  const held = await numbers(q, ...ids);
  await merge(q, ...ids, 'duplicate', (p) => ({
    ...snapshot(p),
    hema_ratings_id: held[ids.indexOf(p)],
  }));
  return (await lastMerge(q, P.source)).id;
};

/** The code of a write the index refuses, when it names the index; else what came instead. */
async function refusedByIndex(q, call) {
  const raised = await refusal(q, call);
  return raised?.message.includes(INDEX) ? raised.code : raised;
}

/** What takes a profile out of the index: who holds its number is nobody's question any more. */
const NOT_LIVE = [
  ['merged away', 'merged_into_id', P.target],
  ['deleted', 'deleted_at', '2026-01-01T00:00:00Z'],
  ['erased', 'account_deleted_at', '2026-01-01T00:00:00Z'],
];

async function theIndex(tx) {
  await scenarioCheck(tx, 'a second live profile with the number is refused', '23505', (q) =>
    refusedByIndex(q, (sp) => type(sp, P.third, '123')),
  );
  await scenarioCheck(tx, 'and so is the number with spaces around it', '23505', (q) =>
    refusedByIndex(q, (sp) => type(sp, P.third, ' 123\t')),
  );
  for (const [state, column, value] of NOT_LIVE) {
    await scenarioCheck(
      tx,
      `a ${state} profile leaves the number free`,
      ['123', '123'],
      async (q) => {
        await q`UPDATE global_persons SET ${q(column)} = ${value} WHERE id = ${P.source}`;
        await type(q, P.third, '123');
        return numbers(q, P.source, P.third);
      },
    );
  }
  await scenarioCheck(tx, 'a blank is no number', ['', ' '], async (q) => {
    await type(q, P.third, ' ');
    return numbers(q, P.target, P.third);
  });
}

async function mergeThenRevert(tx) {
  await scenarioCheck(
    tx,
    'the survivor gives back the number the merge gave it',
    [
      ['123', '123'],
      ['123', null],
    ],
    async (q) => {
      const record = await merged(q);
      const after = await numbers(q, P.source, P.target);
      await revert(q, record);
      return [after, await numbers(q, P.source, P.target)];
    },
  );
  await scenarioCheck(
    tx,
    'a survivor with a number of its own keeps it, and the other one goes back',
    ['123', '999'],
    async (q) => {
      await type(q, P.target, '999');
      await revert(q, await merged(q));
      return numbers(q, P.source, P.target);
    },
  );
  // Its picture in the merge record says it had a number: what it typed since is its own.
  await scenarioCheck(
    tx,
    'a survivor with a number of its own that typed the merged one since keeps that one',
    [null, '123'],
    async (q) => {
      await type(q, P.target, '999');
      const record = await merged(q);
      await type(q, P.target, '123');
      await revert(q, record);
      return numbers(q, P.source, P.target);
    },
  );
  await scenarioCheck(
    tx,
    'a survivor that typed another number since keeps that one',
    ['123', '555'],
    async (q) => {
      const record = await merged(q);
      await type(q, P.target, '555');
      await revert(q, record);
      return numbers(q, P.source, P.target);
    },
  );
}

/** The number the merged-away profile had, met by whoever holds it at the revert. */
async function revertMeetsAHolder(tx) {
  await scenarioCheck(
    tx,
    'a live profile that took the number since keeps it: restored without one',
    [null, '999', '123'],
    async (q) => {
      await type(q, P.target, '999');
      const record = await merged(q);
      await type(q, P.third, ' 123');
      await revert(q, record);
      return [...(await numbers(q, P.source, P.target)), (await numbers(q, P.third))[0].trim()];
    },
  );
  for (const [state, column, value] of NOT_LIVE) {
    await scenarioCheck(
      tx,
      `a ${state} profile with the number does not keep it from the restored one`,
      ['123', '999', '123'],
      async (q) => {
        await type(q, P.target, '999');
        const record = await merged(q);
        await q`UPDATE global_persons SET ${q(column)} = ${value} WHERE id = ${P.third}`;
        await type(q, P.third, '123');
        await revert(q, record);
        return numbers(q, P.source, P.target, P.third);
      },
    );
  }
  await scenarioCheck(
    tx,
    'a survivor that had this number itself keeps it (a merge from before 0299)',
    [null, '123'],
    async (q) => {
      const record = await merged(q);
      await q`UPDATE audit_log SET payload_json =
          jsonb_set(payload_json, '{target,hema_ratings_id}', '"123"') WHERE id = ${record}`;
      await revert(q, record);
      return numbers(q, P.source, P.target);
    },
  );
}

const D = Object.fromEntries(
  [
    'oldest',
    'claimed',
    'claimedFirst',
    'merged',
    'deleted',
    'erased',
    'first',
    'second',
    'blank',
  ].map((name, n) => [name, id(900 + n)]),
);

/** Profiles that share a number, as a database from before 0299 can hold them. */
async function seedShared(q) {
  await q.unsafe(`DROP INDEX public.${INDEX}`);
  const rows = [
    [D.oldest, '2020-01-01', '77', null, {}],
    [D.claimed, '2022-01-01', ' 77 ', U.max, {}],
    [D.claimedFirst, '2021-01-01', '77', U.bob, {}],
    [D.merged, '2019-01-01', '77', null, { merged_into_id: D.claimedFirst }],
    [D.deleted, '2019-01-01', '77', null, { deleted_at: '2026-01-01' }],
    [D.erased, '2018-01-01', '77', null, { account_deleted_at: '2026-01-01' }],
    [D.first, '2020-01-01', '88', null, {}],
    [D.second, '2021-01-01', '88', null, {}],
    [D.blank, '2021-01-01', '  ', null, {}],
  ];
  // The profile a merged one names first: the key is checked row by row.
  for (const [profile, at, number, claim] of rows) {
    await q`INSERT INTO global_persons (id, slug, display_name, given_name, family_name, created_at,
        hema_ratings_id, claimed_by_user_id)
      VALUES (${profile}, ${`shared-${profile}`}, 'S', 'S', 'S', ${at}, ${number}, ${claim})`;
  }
  for (const [profile, , , , state] of rows) {
    if (Object.keys(state).length > 0)
      await q`UPDATE global_persons SET ${q(state)} WHERE id = ${profile}`;
  }
}

async function theCleanUp(tx, heard) {
  await scenarioCheck(
    tx,
    'the migration: the oldest claimed profile keeps the number, else the oldest; it says how many',
    {
      numbers: [null, null, '77', '77', '77', '77', '88', null, null],
      said: ['0299: HEMA Ratings number cleared on 3 profile(s), held by another one'],
      index: '23505',
    },
    async (q) => {
      await q`RESET ROLE`;
      await seedShared(q);
      heard.length = 0;
      await q.unsafe(readFileSync(MIGRATION, 'utf8'));
      return {
        numbers: await numbers(q, ...Object.values(D)),
        said: heard.filter((line) => line.startsWith('0299')),
        index: await refusedByIndex(q, (sp) => type(sp, D.blank, '77')),
      };
    },
  );
}

/** `heard` collects the notices the connection receives. */
export async function oneLiveProfilePerNumber(tx, heard) {
  await theIndex(tx);
  await mergeThenRevert(tx);
  await revertMeetsAHolder(tx);
  await theCleanUp(tx, heard);
}
