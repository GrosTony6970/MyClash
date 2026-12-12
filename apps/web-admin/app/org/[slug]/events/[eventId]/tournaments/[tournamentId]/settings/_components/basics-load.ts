import { kindOfRow } from '../../../_shared/entrant-kind';
import type { TournamentBasics } from './basics-save';

/** The Tournament tab's form of a Tournament row, and its entrants. */
export function basicsOf(row: Record<string, unknown>): {
  form: TournamentBasics;
  entrantCount: number;
} {
  const { kind, teamDefaultSize, blindLineUp, entrantCount } = kindOfRow(row);
  return {
    entrantCount,
    form: {
      entrantKind: kind,
      teamDefaultSize,
      blindLineUp,
      name: row['name'] as string,
      slug: row['slug'] as string,
      weapon: row['weapon'] as string,
      color: (row['color'] as string | null) ?? null,
      maxParticipants: (row['max_participants'] as number | null) ?? null,
      maxWaitlist: (row['max_waitlist'] as number | null) ?? null,
    },
  };
}
