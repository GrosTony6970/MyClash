/**
 * Check 26 of the RLS probe (`scripts/db-rls-probe.mjs`): each AI usage table holds a call's
 * `status` (migration 0292, rulings 1163 and 1166).
 *
 * The API writes a `pending` row before every paid AI call, then `done` or `failed`. The column
 * has no default on purpose: a writer that leaves it out must be refused, not write an unfinished
 * call as `done`. The `packages/db` tests read the migration's text only, and a CHECK whose drop
 * names the wrong constraint fails in silence, so this check asks the live database.
 *
 * For each of the three tables, AS THE OWNER (no web role writes them, 0247) and each write in a
 * savepoint rolled back: a row with the API meter's full column set is taken as `pending`, `done`
 * and `failed`; a row that leaves `status` out is refused by the not-null rule (23502); `'x'` is
 * refused by `<table>_status_check`; the catalogue holds no default on `status` and exactly one
 * CHECK that names it. And a data-quality scan takes the status `budget_reached` (migration 0293).
 */

import { errorOf, OPEN } from './match-rules-probe-kit.mjs';

// The seed's organisation (rls-probe-seed.sql), owner of the published Event `OPEN`.
const ORGANIZATION = 'aaaaaaaa-0000-4000-8000-000000000001';
// A Fighter's global person id: the Fighter usage table names one with no foreign key (0121).
const GLOBAL_PERSON = 'b0f00000-0000-4000-8000-0000000000f1';

// The columns the API's meter writes (`apps/api/src/modules/ai-providers/ai-meter.ts`), per table.
const CALL = { feature: 'rls_probe', provider: 'anthropic', model: 'probe-model', cost_eur: 0.05 };
const TABLES = [
  {
    table: 'ai_usage_log',
    row: { ...CALL, event_id: OPEN, organization_id: ORGANIZATION, organization_ai_key_id: null },
  },
  {
    table: 'fighter_ai_usage_log',
    row: { ...CALL, global_person_id: GLOBAL_PERSON, fighter_ai_key_id: null },
  },
  {
    table: 'platform_ai_usage_log',
    row: { ...CALL, actor_user_id: null, platform_ai_key_id: null },
  },
];

const insert = (sp, table, row) => sp`INSERT INTO ${sp(table)} ${sp(row)}`;

async function writeFailures(tx, table, row) {
  const failures = [];
  for (const status of ['pending', 'done', 'failed']) {
    const error = await errorOf(tx, (sp) => insert(sp, table, { ...row, status }));
    if (error) failures.push(`check 26: a ${status} row of ${table} is refused: ${error.message}`);
  }
  const unnamed = await errorOf(tx, (sp) => insert(sp, table, row));
  if (unnamed?.code !== '23502' || unnamed.column_name !== 'status') {
    failures.push(
      `check 26: a ${table} row with no status is not refused by the not-null rule (${
        unnamed ? unnamed.message : 'taken'
      })`,
    );
  }
  const unknown = await errorOf(tx, (sp) => insert(sp, table, { ...row, status: 'x' }));
  if (unknown?.constraint_name !== `${table}_status_check`) {
    failures.push(
      `check 26: status 'x' on ${table} is not refused by ${table}_status_check (${
        unknown ? unknown.message : 'taken'
      })`,
    );
  }
  return failures;
}

async function catalogueFailures(tx, table) {
  const relation = `public.${table}`;
  const [{ defaults }] = await tx`
    SELECT count(*)::int AS defaults
    FROM pg_attrdef d
    JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
    WHERE d.adrelid = ${relation}::regclass AND a.attname = 'status'`;
  const [{ checks }] = await tx`
    SELECT count(*)::int AS checks
    FROM pg_constraint
    WHERE conrelid = ${relation}::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%status%'`;
  const failures = [];
  if (defaults !== 0) failures.push(`check 26: ${table}.status has a default`);
  if (checks !== 1) failures.push(`check 26: ${table} has ${checks} CHECKs on status, not one`);
  return failures;
}

/**
 * A data-quality scan that a budget stopped ends as `budget_reached` (migration 0293, ruling
 * 1174): the widened CHECK takes it, still refuses any other new value, and is the only one.
 */
async function scanStatusFailures(tx) {
  const scan = (status) => (sp) =>
    sp`INSERT INTO ai_data_quality_scans (status) VALUES (${status})`;
  const failures = [];
  const taken = await errorOf(tx, scan('budget_reached'));
  if (taken) failures.push(`check 26: a budget_reached scan is refused: ${taken.message}`);
  const unknown = await errorOf(tx, scan('x'));
  if (unknown?.constraint_name !== 'ai_data_quality_scans_status_check') {
    failures.push(
      `check 26: scan status 'x' is not refused by ai_data_quality_scans_status_check (${
        unknown ? unknown.message : 'taken'
      })`,
    );
  }
  const [{ checks }] = await tx`
    SELECT count(*)::int AS checks
    FROM pg_constraint
    WHERE conrelid = 'public.ai_data_quality_scans'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%status%'`;
  if (checks !== 1) failures.push(`check 26: a scan has ${checks} CHECKs on status, not one`);
  return failures;
}

/** What is wrong, as sentences; none when all is right. Leaves no row behind. */
export async function aiUsageStatusFailures(tx) {
  const failures = [...(await scanStatusFailures(tx))];
  for (const { table, row } of TABLES) {
    failures.push(
      ...(await writeFailures(tx, table, row)),
      ...(await catalogueFailures(tx, table)),
    );
  }
  return failures;
}
