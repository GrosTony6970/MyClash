import type { ArchiveImages } from './archive-images';
import type { ArchiveRow } from './archive.table-spec';
import type { ArchiveKey } from './archive.tables';

export const ARCHIVE_INCLUDES = ['structure', 'scoring'] as const;
export type ArchiveInclude = (typeof ARCHIVE_INCLUDES)[number];
export type ArchiveScope = 'event' | 'tournament';

export interface ArchiveOptions {
  include: ArchiveInclude;
}

export interface ArchiveSource {
  eventId: string;
  eventSlug: string;
  eventName: string;
  eventStatus: string;
  tournamentId?: string;
  tournamentSlug?: string;
  tournamentName?: string;
  tournamentStatus?: string;
}

export type { ArchiveRow } from './archive.table-spec';

/**
 * One member per archived table, derived from the registry.
 *
 * This was a hand-written interface listing all 41 camelCase keys — one of six
 * places a table had to be named, and the one that at least failed loudly. The
 * registry in `archive.tables.ts` is the single source now: add a table there
 * and this widens with it.
 */
export type ArchiveTables = Record<ArchiveKey, ArchiveRow[]>;

export interface TournamentArchiveReports {
  tournamentId: string;
  tournamentName: string;
  matchesCsv: string;
  exchangesCsv: string;
  resultsCsv: string;
  rankingsCsv: string;
}

export interface MyClashArchive {
  manifest: 'myclash.archive.v1';
  version: 1;
  generatedAt: string;
  scope: ArchiveScope;
  include: ArchiveInclude;
  source: ArchiveSource;
  data: Partial<ArchiveTables> & Pick<ArchiveTables, 'events' | 'tournaments'>;
  reports: {
    tournaments: TournamentArchiveReports[];
  };
  /** The image files of a zip (ruling 403). Absent from a JSON download (ruling 405) and from
   *  any archive made before it. */
  images?: ArchiveImages;
}

export interface RestorePreview {
  manifest: string;
  version: number;
  scope: ArchiveScope;
  include: ArchiveInclude;
  source: ArchiveSource;
  counts: Record<string, number>;
  /** Rows whose image the copy gets as its own file. */
  images: number;
  /** Rows whose image keeps its old link: left out of the zip, or unusable. */
  imagesKept: number;
  warnings: string[];
  canRestore: boolean;
}

export interface RestoreOptions {
  targetOrganizationId?: string;
  targetEventId?: string;
  confirmation?: string;
}

export interface RestoreResult {
  scope: ArchiveScope;
  restoredEventId?: string;
  restoredTournamentId?: string;
  restoredSlug: string;
  counts: Record<string, number>;
  /** Event and Tournament penalty ruleset pins cleared because the target
   *  organisation may not pin them (operator ruling 67). */
  droppedPenaltyRulesetPins: number;
  /** Event compensation settings dropped because the target organisation may
   *  not use their plan (operator ruling 69). */
  droppedCompensationPlans: number;
  /** Rows whose image storage refused to take again: they keep their old link (ruling 408). */
  imagesKept: number;
  /** The archive's Event zone was not an IANA name: the copy is on the default (ruling 415). */
  timezoneReset: boolean;
}
