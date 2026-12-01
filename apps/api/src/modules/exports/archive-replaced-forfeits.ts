import type { ArchiveRow, ArchiveTables } from './archive.types';

/**
 * The forfeits a reserve closed, on an archive made before migration 0295: a record that names its
 * reserve and has no `replaced_at` gets one, its last write (0295's CHECK ties the two). A newer
 * archive keeps its own.
 */
export function withReplacedForfeits(
  data: Pick<ArchiveTables, 'matchForfeits'>,
  restoredAt: string,
): Pick<ArchiveTables, 'matchForfeits'> {
  const closed = (row: ArchiveRow): ArchiveRow =>
    row['replacement_registration_id'] == null || Object.hasOwn(row, 'replaced_at')
      ? row
      : { ...row, replaced_at: row['updated_at'] ?? restoredAt };
  return { matchForfeits: data.matchForfeits.map(closed) };
}
