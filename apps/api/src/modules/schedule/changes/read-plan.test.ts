/**
 * The recorder reads what `apply_schedule_change` writes back (0357). A column the function writes and the
 * recorder does not read would come back empty: a bar without its colour. One the recorder reads and the
 * function does not write would never go back.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BAR_COLUMNS, BOUT_COLUMNS } from './read-plan';

const MIGRATIONS = join(__dirname, '../../../../../../packages/db/migrations');
const latest = readdirSync(MIGRATIONS)
  .sort()
  .map((file) => readFileSync(join(MIGRATIONS, file), 'utf8'))
  .filter((sql) => /function public\.apply_schedule_change\(/.test(sql))
  .at(-1)!;
const written = (pattern: RegExp) => pattern.exec(latest)![1]!;
const names = (list: string) => list.split(',').map((name) => name.trim());

describe('the columns of the plan', () => {
  it('of a bar are the ones that the function writes, and only those', () => {
    const inserted = written(/insert into public\.event_programme_blocks as b \(([^)]*)\)/);
    expect(names(BAR_COLUMNS).sort()).toEqual(
      names(inserted)
        .filter((name) => name !== 'event_id')
        .sort(),
    );
  });

  it('of a bout are the ones that the function writes, its id and its Event', () => {
    const set = written(/update public\.matches m\s+set ([\s\S]*?)\s+from /);
    const columns = names(set).map((part) => part.split(' ')[0]!);
    expect(names(BOUT_COLUMNS)).toEqual([
      'id',
      ...columns,
      'phases!inner(tournaments!inner(event_id))',
    ]);
  });
});
