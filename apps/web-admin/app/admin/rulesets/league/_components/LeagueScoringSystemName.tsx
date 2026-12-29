import Link from 'next/link';
import { nameActionClass } from '@myclash/ui';
import type { LeagueScoringSystemRow } from './LeagueScoringSystemsTable';

/** The name opens what the row's Edit opens (ruling 1879); with no Edit it is plain text. */
export function LeagueScoringSystemName({
  row,
  editHref,
}: {
  row: LeagueScoringSystemRow;
  editHref: string | null;
}) {
  return (
    <>
      <p className="font-medium text-foreground">
        {editHref ? (
          <Link href={editHref} className={nameActionClass}>
            {row.name}
          </Link>
        ) : (
          row.name
        )}
      </p>
      {row.description && <p className="mt-0.5 text-xs text-muted">{row.description}</p>}
    </>
  );
}
