import { describe, expect, it } from 'vitest';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { buildMigrationSchema } from '../../common/testing/migration-schema';
import { BLACK_CARD, teamCardBout, written } from '../penalties/penalties.team-card.fixtures';
import { dto, PAD, setup } from '../protests/protests.fixtures';
import { checkedStamps, insertKeepingWho, STAMP_KEYS } from './slot-stamps';

/**
 * The schema scan (`db-schema-conformance.test.ts`) reads the columns a row literal names at its
 * insert. A card's row, a protest's row and the stamps of a hit are built away from it, so their
 * columns are held to the migrations here.
 */
const schema = buildMigrationSchema();
const noMigrationMakes = (table: string, row: object) =>
  Object.keys(row).filter((column) => !schema.columns.get(table)?.has(column));

describe('every column an entry with a stamp writes is one a migration makes', () => {
  it('the stamps of a hit', async () => {
    const bout = { id: 'm1', redTeamId: null, blueTeamId: null };
    const stamps = await checkedStamps(mockSupabase({}).service as never, bout, {});

    expect(Object.keys(stamps)).toHaveLength(4);
    expect(noMigrationMakes('exchanges', stamps)).toEqual([]);
  });

  it('a card', async () => {
    const t = teamCardBout();
    await t.send(BLACK_CARD);

    const [row] = written(t.db, 'match_penalties', 'insert');
    expect(Object.keys(row!)).toContain('team_slot_id');
    expect(noMigrationMakes('match_penalties', row!)).toEqual([]);
  });

  it('a protest', async () => {
    const { db, service } = setup();
    await service.createProtest('m1', dto(), PAD);

    const row = writesTo(db, 'match_protests')[0]!.row as object;
    expect(Object.keys(row)).toContain('team_slot_id');
    expect(noMigrationMakes('match_protests', row)).toEqual([]);
  });

  it.each(STAMP_KEYS)('what %s clears', async (key) => {
    warningsOf('SlotStamps');
    const error = { code: '23503', message: `violates foreign key constraint "${key}"` };
    const { stamps } = await insertKeepingWho(async () => ({ error }), {}, 'Match m1');

    const table = [...schema.columns.keys()].find((name) => key.startsWith(`${name}_`))!;
    expect(Object.keys(stamps)).not.toEqual([]);
    expect(noMigrationMakes(table, stamps)).toEqual([]);
  });
});
