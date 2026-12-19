/**
 * tournament-settings-words.ts — what follows a change of a Tournament's settings, in the words
 * Claude's settings draft stores (slice S5): what a change of kind clears, from the owner's own
 * clears (`kindColumnsOfSave`), and whether a format change may end the Tournament.
 */
import { formatOrDamaged, type TournamentFormat } from '@myclash/types/tournament-format';
import type { SupabaseClient } from '@supabase/supabase-js';
import { kindColumnsOfSave, type EntrantKind } from '../events/tournament-kind';
import { tournamentPhasesOf } from '../events/tournament-phases';
import { lastPartOf } from '../format-progress/last-part';
import { poolPhasesOf } from '../phases/pool-phases';
import type { CLEARS } from './tournament-settings-action';
import type { SettingsRow } from './tournament-settings-checks';

type Clear = (typeof CLEARS)[number];

/** Each column a change of kind clears: its words, and the setting that, sent too, sets it. */
const CLEARED: Record<string, { words: Clear; setBy?: string }> = {
  max_waitlist: { words: 'waitlist', setBy: 'maxWaitlist' },
  format_json: { words: 'format', setBy: 'format' },
  team_default_size: { words: 'teamSize', setBy: 'teamDefaultSize' },
  blind_line_up: { words: 'lineUp' },
  team_rules: { words: 'teamRules' },
  seat_weapons: { words: 'seatWeapons' },
  armoury: { words: 'armoury' },
};

/** A stored value that holds something: not null, not off, not an empty list. */
const holds = (value: unknown) =>
  !(
    value === null ||
    value === undefined ||
    value === false ||
    (Array.isArray(value) && value.length === 0)
  );

/**
 * What a change of kind clears that the Tournament holds now, by the owner's own clears: to team,
 * its waiting list and a format a team cannot run; to individual, its team size, line-up, team
 * rules, seat weapons and Armoury. A setting the same draft sets is not cleared.
 */
export function clearsOf(row: SettingsRow, changes: Record<string, unknown>): Clear[] {
  const kind = changes['entrantKind'] as EntrantKind | undefined;
  if (kind === undefined) return [];
  const columns = kindColumnsOfSave(row['entrant_kind'], { entrantKind: kind }, row['format_json']);
  return Object.entries(CLEARED)
    .filter(
      ([column, { setBy }]) =>
        column in columns && holds(row[column]) && !(setBy && setBy in changes),
    )
    .map(([, { words }]) => words);
}

/**
 * Whether a format change may end the Tournament (ruling 81): its ending dropped while the phase
 * of its new last part exists. Whether that part is over is asked by the save's own follow-up,
 * after the write: the words say "may".
 */
export async function mayEndOf(
  db: SupabaseClient,
  row: SettingsRow,
  sent: TournamentFormat | undefined,
): Promise<boolean> {
  if (sent === undefined || sent.ending !== 'none') return false;
  const before = formatOrDamaged(row['format_json']);
  if (before === 'damaged' || before.ending === 'none') return false;
  const part = lastPartOf(sent);
  if (part.kind === 'swiss') return (await tournamentPhasesOf(db, row.id)).types.includes('swiss');
  if (part.kind !== 'pools') return false;
  return (await poolPhasesOf(db, row.id)).some((phase) => phase.round === part.round);
}
