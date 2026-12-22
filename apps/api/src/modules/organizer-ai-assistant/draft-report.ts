/**
 * draft-report.ts — the people of one of Claude's drafts of a list (slice S6, ruling 1061), as its
 * words, its skips and the report of its Apply name them: the name, and the club when the draft shows
 * it, because another person of the Event has that name.
 */
import type {
  DraftReport,
  DraftSkip,
  DraftSkipReason,
  ReadablePerson,
  ReportedPerson,
} from '@myclash/types';
import { shownName, type ShownPerson } from '../persons/person-by-name';

/**
 * The kinds that write a list of people, or of places, one by one and may miss some of them (ruling
 * 1061.6), the lock of the referees, whose messages may miss somebody, a Team draw, which deals after
 * the yes, and the ratings of the teams read again (slice S9).
 * Their `apply` answers a `DraftReport`; the result of any other kind stays unread.
 */
const REPORTING_KINDS: ReadonlySet<unknown> = new Set([
  'add_people',
  'register',
  'unregister',
  'update_referees',
  'set_pool_crew',
  'lock_referee_plan',
  'draw_teams',
  'refresh_team_ratings',
]);

type Action = Record<string, unknown>;

export const isRecord = (value: unknown): value is Action =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A list's entries, whatever the stored action holds. */
export const recordsIn = (value: unknown): Action[] =>
  Array.isArray(value) ? (value as unknown[]).filter(isRecord) : [];

/** What is wrong with how a stored person is named: `where` is their place, the text never quoted. */
export const nameFaults = ({ name, club }: Action, where: string): string[] => [
  ...(shownName(name) ? [] : [`${where} has no name to show`]),
  ...(club === undefined || club === null || shownName(club)
    ? []
    : [`${where} has a club that cannot be shown`]),
];

/** A stored person as the words take them: a name or a club that cannot be shown is absent. */
export function readablePerson({ name, club }: Action): ReadablePerson {
  const shown = club === null ? null : (shownName(club) ?? undefined);
  return { name: shownName(name) ?? undefined, ...(shown === undefined ? {} : { club: shown }) };
}

/** A person left out, named as the draft shows them. */
export const skipOf = ({ name, club }: ShownPerson, reason: DraftSkipReason): DraftSkip => ({
  name,
  ...(club === undefined ? {} : { club }),
  reason,
});

/** A person of a draft as its report names them: as the draft showed them. */
export const reported = ({ name, club }: ShownPerson): ReportedPerson =>
  club === undefined ? name : { name, club };

/** What an Apply did, person by person, or undefined for a draft whose kind reports nothing. */
export function draftReportOf(
  results: ReadonlyArray<{ kind: unknown; result: unknown }>,
): DraftReport | undefined {
  return results.find(({ kind }) => REPORTING_KINDS.has(kind))?.result as DraftReport | undefined;
}
