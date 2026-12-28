/**
 * roster-rows.ts — the rows the one loop writes on an Event's roster (`PersonsService.saveRows`),
 * what happened to each, and the two reports made of that: the CSV import's (`importReportOf`) and
 * the people draft's (`peopleReportOf`, slice S6, ruling 1061.6). Pure: no read, no write.
 */
import type {
  CsvImportEntries,
  CsvImportReport,
  DraftReport,
  DraftSkip,
  IdentityMintReason,
} from '@myclash/types';
import type { PROFILE_NOT_LIVE_CODE } from '@myclash/types/profile-not-live';
import { clubOrNone } from './club-by-name';
import type { CsvRow, InvalidCsvRow, RowPlace } from './csv-import.service';
import type { ImportedPerson } from './import-entries.service';

/** A row to write, and its place: its line in the file, or its place in a list (from 1). */
export type RosterLine = CsvRow & RowPlace;

/** The profile a row is linked to: none (it is resolved), or a look for it that failed. */
export type RowPick = { linkTo: string | null } | 'failed';

/** How the loop treats a caller's rows, where the import and a list of people differ. */
export interface RowSource {
  /** The row, for the log: its place, never its name. */
  place(row: RosterLine): string;
  /** The profile a row is linked to; `'gone'`: it is not live any more, so the row is refused. */
  pick(row: RosterLine): Promise<RowPick | 'gone'>;
  /** The Club a row names, found or made, or none. A look that failed throws. */
  clubOf(row: RosterLine): Promise<string | null>;
}

/** What the loop did with a row. */
export type RowOutcome =
  | {
      kind: 'duplicate';
      reason: 'already_on_roster' | 'repeated_in_file';
      /** The address of the person of the roster it repeats, whole: a report masks it. */
      existingEmail: string | null;
      /** The person it repeats, of the roster or of an earlier row; null when that row was not saved. */
      personId: string | null;
    }
  | { kind: 'refused'; reason: typeof PROFILE_NOT_LIVE_CODE | 'not_saved' }
  /** `'failed'`: saved without its profile (operator ruling 1273). */
  | { kind: 'saved'; personId: string; minted: IdentityMintReason | 'failed' | null };

export interface RowDone {
  row: RosterLine;
  outcome: RowOutcome;
}

const nameOf = (row: CsvRow) => `${row.given_name} ${row.family_name}`;

/** The people of these rows who are on the roster now, new or not, for the Tournaments (UX U21). */
export const peopleOnRoster = (done: readonly RowDone[]): ImportedPerson[] =>
  done.flatMap(({ row, outcome }) => {
    const personId = outcome.kind === 'refused' ? null : outcome.personId;
    if (!personId) return [];
    return [{ line: row.line, name: nameOf(row), personId, tournaments: row.tournaments }];
  });

/** The import's report: the rows the parser refused, then what the loop did with the others. */
export function importReportOf(
  invalid: readonly InvalidCsvRow[],
  done: readonly RowDone[],
  newClubsForReview: string[],
  maskEmail: (email: string) => string,
  entries: CsvImportEntries,
): CsvImportReport {
  const report: CsvImportReport = {
    ...entries,
    created: 0,
    duplicates: [],
    invalid: invalid.map(({ index: _index, ...problem }) => problem),
    withoutProfile: [],
    newClubsForReview,
    unmatchableIdentities: [],
  };
  for (const { row, outcome } of done) {
    const { line } = row;
    const name = nameOf(row);
    if (outcome.kind === 'duplicate') {
      const { reason, existingEmail } = outcome;
      const masked = existingEmail ? maskEmail(existingEmail) : null;
      report.duplicates.push({ line, name, reason, existingEmail: masked });
    } else if (outcome.kind === 'refused') {
      const raw = `${row.given_name},${row.family_name},${row.email?.toLowerCase() ?? ''}`;
      report.invalid.push({ line, reason: outcome.reason, raw });
    } else {
      report.created++;
      if (outcome.minted === 'failed') {
        report.withoutProfile.push({ line, name: name.trim(), reason: 'saved_without_profile' });
      }
      // Only the unmatchable kind is worth an organizer's attention: a first
      // sighting links on its own next time, this one never will.
      if (outcome.minted === 'unmatchable') report.unmatchableIdentities.push(name.trim());
    }
  }
  return report;
}

/** A person to add to an Event's roster from a list, not a file: the people Claude adds. */
export interface PersonToAdd {
  givenName: string;
  familyName: string;
  /** The Club as named: the known one of that name, else a new one (`club-by-name.ts`). */
  club?: string;
  hemaRatingsId?: string;
  email?: string;
}

/** A list of people as the loop's rows: `line` is each one's place in the list, from 1. */
export const rowsOfPeople = (people: readonly PersonToAdd[]): RosterLine[] =>
  people.map((person, index) => ({
    index,
    line: index + 1,
    given_name: person.givenName.trim(),
    family_name: person.familyName.trim(),
    email: person.email?.trim().toLowerCase() || undefined,
    club: clubOrNone(person.club),
    hema_ratings_id: person.hemaRatingsId?.trim() || undefined,
  }));

/** A skip's reason in a list's words: the list is no file. */
export const listSkipReason = (reason: 'already_on_roster' | 'repeated_in_file') =>
  reason === 'repeated_in_file' ? 'repeated_in_list' : reason;

/**
 * The people draft's report, by name: never an address, masked or not (ruling 1053), and never a
 * row. What has nobody to name is left out.
 */
export function peopleReportOf(done: readonly RowDone[], newClubs: string[]): DraftReport {
  const named = (keep: (outcome: RowOutcome) => boolean) =>
    done.filter(({ outcome }) => keep(outcome)).map(({ row }) => nameOf(row));
  const saved = (minted: 'failed' | 'unmatchable') =>
    named((outcome) => outcome.kind === 'saved' && outcome.minted === minted);
  const skipped = done.flatMap(({ row, outcome }): DraftSkip[] =>
    outcome.kind === 'duplicate'
      ? [{ name: nameOf(row), reason: listSkipReason(outcome.reason) }]
      : [],
  );
  const withoutProfile = saved('failed');
  const unmatchable = saved('unmatchable');
  return {
    done: named((outcome) => outcome.kind === 'saved'),
    skipped,
    notSaved: named((outcome) => outcome.kind === 'refused'),
    ...(withoutProfile.length > 0 ? { withoutProfile } : {}),
    ...(unmatchable.length > 0 ? { unmatchable } : {}),
    ...(newClubs.length > 0 ? { newClubs } : {}),
  };
}
