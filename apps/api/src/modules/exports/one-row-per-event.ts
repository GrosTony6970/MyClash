import { REFEREE_RULE_DEFAULTS } from '../referees/settings.service';
import type { ArchiveRow } from './archive.table-spec';

/**
 * The one row an Event has of its referee rules and of its theme, out of an archive made before 0363,
 * which may hold several. The choice is 0363's: the rows come ordered by a random id, so "the last"
 * was most often a row of defaults, and the cap the organiser had set was gone.
 */
export function theEventsRules(rows: readonly ArchiveRow[]): ArchiveRow[] {
  const own = rows.filter((row) => !row['tournament_id']);
  return first(own, (row) => [isAllDefaults(row) ? 0 : 1, String(row['created_at'] ?? '')]);
}

/** A theme is one image: a row that holds it goes before one that does not. */
export function theEventsTheme(rows: readonly ArchiveRow[]): ArchiveRow[] {
  return first(rows, (row) => [row['hero_image_url'] ? 1 : 0, '']);
}

/** The row with the greatest key, as a list of one, or none. */
function first(rows: readonly ArchiveRow[], keyOf: (row: ArchiveRow) => [number, string]) {
  const sorted = [...rows].sort((a, b) => {
    const [ka, da] = keyOf(a);
    const [kb, db] = keyOf(b);
    return kb - ka || db.localeCompare(da) || String(b['id']).localeCompare(String(a['id']));
  });
  return sorted.slice(0, 1);
}

function isAllDefaults(row: ArchiveRow): boolean {
  return Object.entries(REFEREE_RULE_DEFAULTS).every(([key, value]) => {
    const column = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
    // An older archive has no column for a newer rule: the default is what it means.
    return row[column] === undefined || row[column] === value;
  });
}
