import { describe, expect, it } from 'vitest';
import { EVENT_IMPORT_COLUMNS, GLOBAL_IMPORT_COLUMNS } from './csv-columns';
import { CsvImportService } from './csv-import.service';

/**
 * The gender cell of a CSV import (Call 49, ruling 1323), for both imports (an Event's roster,
 * the super admin's Global Profiles): one parser reads it. Story: Marc's roster says "Femme" for
 * Zoé and "Mixte" for Yann. Before 7b both were stored as typed; now Zoé's reads `woman`, and
 * Yann's row is refused with the cell, as a birth date the import cannot read.
 */
const parse = (columns: typeof EVENT_IMPORT_COLUMNS, rows: string) =>
  new CsvImportService().parse(
    Buffer.from(`given_name,family_name,gender_category\n${rows}`, 'utf-8'),
    columns,
  );

describe.each([
  ['an Event roster', EVENT_IMPORT_COLUMNS],
  ['the Global Profiles', GLOBAL_IMPORT_COLUMNS],
] as const)('the gender cell, in %s', (_, columns) => {
  it('reads "Femme" as woman', () => {
    const result = parse(columns, 'Zoé,Exemple,Femme');
    expect(result.invalid).toEqual([]);
    expect(result.rows[0]?.gender_category).toBe('woman');
  });

  it('refuses a row whose gender it cannot read, naming the cell', () => {
    const result = parse(columns, 'Yann,Exemple,Mixte\nZoé,Exemple,F');
    expect(result.invalid).toEqual([
      expect.objectContaining({ line: 2, reason: 'invalid_gender_category', value: 'Mixte' }),
    ]);
    expect(result.rows.map((row) => [row.given_name, row.gender_category])).toEqual([
      ['Zoé', 'woman'],
    ]);
  });

  it('takes an empty cell as not said', () => {
    const result = parse(columns, 'Xavier,Exemple,');
    expect(result.invalid).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.gender_category).toBeUndefined();
  });
});
