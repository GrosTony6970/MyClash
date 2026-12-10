import { describe, expect, it } from 'vitest';
import { buildMigrationSchema } from '../../common/testing/migration-schema';
import { columnsFromSelect, embedsFromSelect } from '../../common/testing/supabase-select-parse';
import { SUMMARY_TOURNAMENT_SELECT } from '../matches/match-summaries';
import { ORDERS_SELECT } from './orders-read';

/**
 * Does every column the read of a pair names still EXIST? `ORDERS_SELECT` is a constant (and so is
 * `SUMMARY_TOURNAMENT_SELECT`), which
 * `db-schema-conformance.test.ts` does not scan, so this reads it through the same parser, against
 * the same replay of the migrations, as `matches/bout-columns.schema.test.ts` does.
 */

const schema = buildMigrationSchema();

/** The columns a select names that `table` does not have. Refuses a select that names none. */
function missingColumns(table: string, columns: string[]): string[] {
  expect(columns, `the select names no column on ${table}: the parser read nothing`).not.toEqual(
    [],
  );
  const known = schema.columns.get(table);
  if (!known) return [`${table} (no CREATE TABLE in any migration)`];
  return columns.filter((column) => !known.has(column)).map((column) => `${table}.${column}`);
}

describe('the columns of the read of a pair', () => {
  it('replays 0301 accurately enough to be trusted', () => {
    expect(schema.columns.get('match_orders')).toContain('client_uuid');
    expect(schema.columns.get('match_orders')).toContain('voided');
  });

  it('asks match_orders only for columns it has', () => {
    expect(missingColumns('match_orders', columnsFromSelect(ORDERS_SELECT, {}))).toEqual([]);
  });

  it('asks the member’s row and its Person only for columns they have', () => {
    const [slots, ...others] = embedsFromSelect(ORDERS_SELECT, {});
    expect(others).toEqual([]);
    expect(slots?.target).toBe('team_slots');
    expect(missingColumns('team_slots', slots!.columns)).toEqual([]);
    const [persons] = slots!.embeds;
    expect(persons?.target).toBe('persons');
    expect(missingColumns('persons', persons!.columns)).toEqual([]);
  });

  // The summary's Tournament read carries the blind line-up switch beside it (slice 5, T5), and
  // the weapon per number (slice 7c).
  it("asks the summary's Tournament only for columns it has", () => {
    expect(schema.columns.get('tournaments')).toContain('blind_line_up');
    expect(schema.columns.get('tournaments')).toContain('seat_weapons');
    expect(missingColumns('tournaments', columnsFromSelect(SUMMARY_TOURNAMENT_SELECT, {}))).toEqual(
      [],
    );
  });
});
