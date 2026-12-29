import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RulesetRegistry } from '@myclash/rulesets';
import { canonicalZone, DEFAULT_EVENT_TIMEZONE } from '@myclash/time';
import { eventSlugFromName, eventSlugWithSuffix } from '@myclash/types';
import { createStoredZip } from '../../common/stored-zip';
import { archivedEventRefusal } from '../../common/event-readonly/event-readonly.guard';
import { withFighterStatusCauses } from './archive-fighter-status';
import { withKnownGender } from './archive-gender';
import { dropRestoredNameArrivals } from './archive-name-arrivals';
import { withKnownTournaments } from './archive-format';
import { withReplacedForfeits } from './archive-replaced-forfeits';
import { withSwissWithdrawalKind } from './archive-swiss-entrants';
import { boutsWithTheirCopies, carriesBoutsWithoutCopies } from './archive-match-rules';
import { dropRestoredPins } from './archive-pins';
import { assertRestoredRulesetsUsable } from './archive-rulesets';
import { assertOneBracketPerTournament } from './archive-brackets';
import { readArchivedRows } from './archive-read';
import { theEventsRules, theEventsTheme } from './one-row-per-event';
import { danglingReferences, describeDangling } from './archive-references';
import { ARCHIVE_DATA_MAX_BYTES, ARCHIVE_UPLOAD, readArchiveFile } from './archive-file';
import { collectArchiveImages } from './archive-images';
import { imagesOfArchive, restoreArchiveImages, type UsableImage } from './archive-images-restore';
import {
  buildTournamentReportRows,
  buildTournamentReports,
  safeFilename,
  type TournamentReportRows,
} from './archive-reports';
import { ID_MAP_NAMES } from './archive.table-spec';
import type { CollectContext, CollectRule, CollectRules, IdMapName } from './archive.table-spec';
import {
  ARCHIVE_TABLES,
  INSERT_ORDER,
  SHARED_FK_COLUMNS,
  TABLE_TO_ARCHIVE_KEY,
  collectRuleFor,
  emptyArchiveTables,
  idMapNameForTable,
  jsonIdPathsFor,
} from './archive.tables';
import type { ArchiveTableName } from './archive.tables';
import { eventSlugCandidates, eventWriteRefusal, freeEventSlug } from '../events/event-slug-free';
import { OrganizationsService } from '../organizations/organizations.service';
import { SelectableRulesetsService } from '../rulesets/selectable-rulesets.service';
import { SupabaseService } from '../supabase/supabase.service';
import { insertAuditLog } from '../../common/audit-log';
import { databaseFailed } from '../../common/database-failed';
import { entrantKindRefusal } from '../../common/entrant-kind-refusal';
import type {
  ArchiveInclude,
  ArchiveOptions,
  ArchiveRow,
  ArchiveScope,
  ArchiveTables,
  MyClashArchive,
  RestoreOptions,
  RestorePreview,
  RestoreResult,
} from './archive.types';

type QueryError = { message: string; code?: string };
type QueryResult<T> = { data: T | null; error: QueryError | null };
type QueryListResult = { data: ArchiveRow[] | null; error: QueryError | null };
type QueryChain = PromiseLike<QueryListResult> & {
  select: (columns?: string, options?: Record<string, unknown>) => QueryChain;
  eq: (column: string, value: unknown) => QueryChain;
  in: (column: string, values: unknown[]) => QueryChain;
  order: (column: string, options?: Record<string, unknown>) => QueryChain;
  range: (from: number, to: number) => QueryChain;
  gt: (column: string, value: unknown) => QueryChain;
  limit: (count: number) => QueryChain;
  insert: (payload: ArchiveRow | ArchiveRow[]) => QueryChain;
  maybeSingle: () => Promise<QueryResult<ArchiveRow>>;
  single: () => Promise<QueryResult<ArchiveRow>>;
};
type DbClient = {
  from: (table: string) => QueryChain;
  rpc?: (
    name: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: unknown }>;
};

// crossOrg = the restored copy lands in a different organization than the
// source. Org-level references (venues, penalty rulesets, compensation plans)
// aren't copied, so rows/columns that depend on them are dropped or nulled.
// boutsWithoutCopies = an archive made before 0229: its bouts take copies of
// their rules before they are written (`archive-match-rules.ts`).
type RestoreTargets = {
  targetEventId?: string;
  targetTournamentId?: string;
  crossOrg?: boolean;
  boutsWithoutCopies?: boolean;
  /** The images to store again in the copy's own folders (`archive-images.ts`). */
  images?: readonly UsableImage[];
};

/**
 * Rewrite every id reachable at `path` through `map`.
 *
 * A path that matches nothing is a no-op: an older archive simply has not got
 * the key, and a `set-sides` adjustment has no `aRegistrationId`. An id with no
 * entry in the map is left alone, matching `mapFk` — that is how a reference to
 * something outside the archive survives instead of becoming undefined.
 *
 * Kept out of `remapRow` so the switch stays a flat list of column statements.
 */
function remapJsonIdPath(row: ArchiveRow, path: string, map: Map<string, string>): void {
  const remap = (node: unknown, segments: string[]): unknown => {
    if (node === null || node === undefined) return node;

    if (segments.length === 0) {
      return typeof node === 'string' ? (map.get(node) ?? node) : node;
    }

    const [head, ...rest] = segments;
    if (head === '[]') {
      if (!Array.isArray(node)) return node;
      return node.map((element) => remap(element, rest));
    }
    if (typeof node !== 'object' || Array.isArray(node)) return node;

    const record = node as Record<string, unknown>;
    if (!(head! in record)) return node;
    return { ...record, [head!]: remap(record[head!], rest) };
  };

  // 'a.b[].c' → ['a', 'b', '[]', 'c']
  const segments = path
    .split('.')
    .flatMap((part) => (part.endsWith('[]') ? [part.slice(0, -2), '[]'] : [part]))
    .filter((part) => part.length > 0);

  const [column, ...rest] = segments;
  if (!column || !(column in row)) return;
  row[column] = remap(row[column], rest);
}

const RESTORE_CONFIRMATION = 'RESTORE MYCLASH ARCHIVE';

@Injectable()
export class ArchiveService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
    // Value imports: Nest needs the runtime classes for DI metadata. A restore
    // sets the ruleset pair of its Tournaments and bouts (`archive-rulesets.ts`).
    private readonly registry: RulesetRegistry,
    private readonly selectableRulesets: SelectableRulesetsService,
  ) {}

  /** Both restores, before anything is written: `archive-rulesets.ts`. */
  private assertRestoredRulesets(data: ArchiveTables, orgId: string, userId: string) {
    const rulesets = { registry: this.registry, selectable: this.selectableRulesets };
    return assertRestoredRulesetsUsable(rulesets, data, orgId, userId);
  }

  async assertEventAdmin(eventId: string, userId: string): Promise<ArchiveRow> {
    const event = await this.getRequiredRow('events', eventId, 'Event');
    await this.orgs.assertOrgRole(event['organization_id'] as string, userId, 'admin');
    return event;
  }

  async assertTournamentAdmin(
    tournamentId: string,
    userId: string,
  ): Promise<{ event: ArchiveRow; tournament: ArchiveRow }> {
    const tournament = await this.getRequiredRow('tournaments', tournamentId, 'Tournament');
    const event = await this.assertEventAdmin(tournament['event_id'] as string, userId);
    return { event, tournament };
  }

  async generateEventArchive(
    eventId: string,
    userId: string,
    options: ArchiveOptions,
  ): Promise<MyClashArchive> {
    const event = await this.assertEventAdmin(eventId, userId);
    const tables = await this.collectEventTables(event, options.include);
    return this.buildArchive('event', event, null, tables, options.include);
  }

  async generateTournamentArchive(
    tournamentId: string,
    userId: string,
    options: ArchiveOptions,
  ): Promise<MyClashArchive> {
    const { event, tournament } = await this.assertTournamentAdmin(tournamentId, userId);
    const tables = await this.collectTournamentTables(event, tournament, options.include);
    return this.buildArchive('tournament', event, tournament, tables, options.include);
  }

  /** The four reports of one Tournament, as rows: a single download writes the file asked for. */
  async generateTournamentReportRows(
    tournamentId: string,
    userId: string,
  ): Promise<TournamentReportRows> {
    const { event, tournament } = await this.assertTournamentAdmin(tournamentId, userId);
    const tables = await this.collectTournamentTables(event, tournament, 'scoring');
    return buildTournamentReportRows(tournament, tables);
  }

  async previewRestore(buffer: Buffer, _userId: string): Promise<RestorePreview> {
    const { archive, entries } = this.parseArchive(buffer);
    const counts = this.countArchiveRows(archive);
    const images = imagesOfArchive(archive, normalizeArchiveTables(archive.data), entries);
    const warnings: string[] = [];
    const sourceStatus =
      archive.scope === 'tournament' ? archive.source.tournamentStatus : archive.source.eventStatus;
    if (sourceStatus === 'running') {
      warnings.push('Archives captured from running events or tournaments cannot be restored.');
    }
    const dangling = danglingReferences(archive);
    if (dangling.length > 0) warnings.push(describeDangling(dangling));

    return {
      manifest: archive.manifest,
      version: archive.version,
      scope: archive.scope,
      include: archive.include,
      source: archive.source,
      counts,
      images: images.usable.reduce((sum, image) => sum + image.refs.length, 0),
      imagesKept: images.keptLinks,
      warnings,
      canRestore: warnings.length === 0,
    };
  }

  async restoreArchiveCopy(
    buffer: Buffer,
    userId: string,
    options: RestoreOptions,
  ): Promise<RestoreResult> {
    if (options.confirmation !== RESTORE_CONFIRMATION) {
      throw new BadRequestException(
        `Restore confirmation must exactly match: ${RESTORE_CONFIRMATION}`,
      );
    }
    const { archive, entries } = this.parseArchive(buffer);
    const sourceStatus =
      archive.scope === 'tournament' ? archive.source.tournamentStatus : archive.source.eventStatus;
    if (sourceStatus === 'running') {
      throw new ConflictException(
        'Cannot restore an archive captured while the source was running.',
      );
    }
    // Before any write. A restore is not one transaction, so a reference that
    // fails its foreign key halfway leaves every table before it written.
    const dangling = danglingReferences(archive);
    if (dangling.length > 0) throw new BadRequestException(describeDangling(dangling));

    // Checked on the archive's own rows and ids, before a restore rewrites any of them.
    const tables = normalizeArchiveTables(archive.data);
    assertOneBracketPerTournament(archive.scope, tables.phases);
    const images = imagesOfArchive(archive, tables, entries).usable;
    if (archive.scope === 'event') {
      return this.restoreEventCopy(archive, userId, options, images);
    }
    return this.restoreTournamentCopy(archive, userId, options, images);
  }

  /** The JSON download keeps image links only (ruling 405). */
  archiveToJsonBuffer(archive: MyClashArchive): Buffer {
    return Buffer.from(JSON.stringify(archive, null, 2), 'utf8');
  }

  /** The zip: the manifest, the reports, and the stored images that fit (ruling 403). */
  async archiveToZipBuffer(archive: MyClashArchive): Promise<Buffer> {
    const reports: Record<string, string> = {};
    for (const report of archive.reports.tournaments) {
      const prefix = `reports/${safeFilename(report.tournamentName)}`;
      reports[`${prefix}/matches.csv`] = report.matchesCsv;
      reports[`${prefix}/exchanges.csv`] = report.exchangesCsv;
      reports[`${prefix}/results.csv`] = report.resultsCsv;
      reports[`${prefix}/rankings.csv`] = report.rankingsCsv;
    }
    const { manifest, files } = await collectArchiveImages({
      storage: this.supabase.service.storage,
      scope: archive.scope,
      data: archive.data,
      serialise: (images) => JSON.stringify({ ...archive, images }, null, 2),
      otherEntries: Object.entries(reports).map(([name, text]) => ({
        name,
        bytes: Buffer.byteLength(text, 'utf8'),
      })),
      maxZipBytes: ARCHIVE_UPLOAD.maxBytes,
      maxDataBytes: ARCHIVE_DATA_MAX_BYTES,
    });
    return createStoredZip({ 'manifest.json': manifest, ...reports, ...files });
  }

  /**
   * Fighter exchange stats are computed on-read (fighter_exchange_stats, 0128),
   * so restored rows are reflected immediately: no derived-data refresh is
   * needed after either restore.
   */
  private async restoreEventCopy(
    archive: MyClashArchive,
    userId: string,
    options: RestoreOptions,
    images: readonly UsableImage[],
  ): Promise<RestoreResult> {
    const targetOrganizationId =
      options.targetOrganizationId ??
      (archive.data.events[0]?.['organization_id'] as string | undefined);
    if (!targetOrganizationId) {
      throw new BadRequestException('targetOrganizationId is required for event restore.');
    }
    await this.orgs.assertOrgRole(targetOrganizationId, userId, 'admin');

    const maps = createIdMaps();
    const sourceEvent = archive.data.events[0];
    if (!sourceEvent) throw new BadRequestException('Archive does not contain an event.');

    const restoredEventId = randomUUID();
    maps.events.set(sourceEvent['id'] as string, restoredEventId);
    // Self-map, and NOT redundant: the row below is rewritten to carry
    // `restoredEventId`, and `insertMappedTables` pre-seeds each table's id map
    // with a fresh UUID for any row id it has not seen as a KEY. Without this
    // the event would be inserted under a third id while its children still
    // pointed at `restoredEventId`. See `restoreTournamentCopy` for the same.
    maps.events.set(restoredEventId, restoredEventId);
    const restoredSlug = await this.uniqueEventSlug(
      sourceEvent['slug'] as string,
      `restored-${restoredEventId.slice(0, 8)}`,
    );

    // Only an IANA name is stored, in its one spelling; any other becomes the default, and the
    // result says so (ruling 415).
    const zone = canonicalZone(sourceEvent['timezone']);
    const data = normalizeArchiveTables(archive.data);
    data.events = [
      this.cleanRow({
        ...sourceEvent,
        id: restoredEventId,
        organization_id: targetOrganizationId,
        slug: restoredSlug,
        name: `${sourceEvent['name'] as string} (restored)`,
        timezone: zone ?? DEFAULT_EVENT_TIMEZONE,
        status: 'draft',
        created_at: undefined,
        updated_at: undefined,
      }),
    ];

    // One row of referee rules and one theme per Event (0363): an older archive may hold more.
    data.poolAssignmentSettings = theEventsRules(data.poolAssignmentSettings);
    data.themes = theEventsTheme(data.themes);

    const crossOrg =
      (sourceEvent['organization_id'] as string | undefined) !== targetOrganizationId;
    await this.assertRestoredRulesets(data, targetOrganizationId, userId);
    const droppedPins = await dropRestoredPins(this.supabase, data, targetOrganizationId);
    const imagesKept = await this.insertMappedTables(data, maps, {
      targetEventId: restoredEventId,
      crossOrg,
      boutsWithoutCopies: carriesBoutsWithoutCopies(archive.data),
      images,
    });
    await this.auditRestore(userId, 'event', sourceEvent['id'] as string, restoredEventId);
    return {
      scope: 'event',
      restoredEventId,
      restoredSlug,
      counts: this.countArchiveRows(archive),
      ...droppedPins,
      imagesKept,
      timezoneReset: zone === null,
    };
  }

  private async restoreTournamentCopy(
    archive: MyClashArchive,
    userId: string,
    options: RestoreOptions,
    images: readonly UsableImage[],
  ): Promise<RestoreResult> {
    if (!options.targetEventId) {
      throw new BadRequestException('targetEventId is required for tournament restore.');
    }
    const targetEvent = await this.assertEventAdmin(options.targetEventId, userId);
    if (targetEvent['status'] === 'running') {
      throw new ConflictException('Cannot restore into a running event.');
    }
    // The archived-Event lock cannot place this route: the Event is a query or
    // body field it does not read. An archived Event takes no new Tournament (ruling 222).
    if (targetEvent['status'] === 'archived') {
      throw archivedEventRefusal();
    }

    const data = normalizeArchiveTables(archive.data);
    const sourceTournament = data.tournaments[0];
    if (!sourceTournament) throw new BadRequestException('Archive does not contain a tournament.');

    const maps = createIdMaps();
    const restoredTournamentId = randomUUID();
    maps.tournaments.set(sourceTournament['id'] as string, restoredTournamentId);
    // The self-map `restoreEventCopy` has, and this path was missing: the row is
    // rewritten to carry `restoredTournamentId`, so without a KEY for that id
    // `insertMappedTables` pre-seeds it to a fresh UUID and inserts the
    // tournament under a THIRD id — while every registration, phase and match
    // still points at `restoredTournamentId`. Each child insert then violated
    // its foreign key, so a tournament restore 400d every time.
    maps.tournaments.set(restoredTournamentId, restoredTournamentId);
    maps.events.set(archive.source.eventId, options.targetEventId);
    const restoredSlug = await this.uniqueTournamentSlug(
      options.targetEventId,
      `${sourceTournament['slug'] as string}-restored-${restoredTournamentId.slice(0, 8)}`,
    );

    data.events = [];
    data.themes = [];
    // The referee rules are the Event's, one row (0363), and the target has its own.
    data.poolAssignmentSettings = [];
    // Restoring back into the event the tournament came from: the people, the
    // custom referee skills and the Lices are ALREADY there. Self-map their ids so every
    // reference resolves to the existing rows, and carry none of them, or the
    // copy duplicates the whole roster and skill catalogue.
    //
    // Into a DIFFERENT event they are carried and re-minted, which is what
    // makes `referee_assignments.role` and `tournament_slot_allowed_skills.
    // skill_id` land on the target event's own skills instead of naming the
    // source event's. The Lices its bouts use are recreated there too, or every
    // restored bout would keep a Lice of the source event (see
    // `licesForAnotherEvent`).
    if (options.targetEventId === archive.source.eventId) {
      data.lices = [];
      for (const person of data.persons) {
        maps.persons.set(person['id'] as string, person['id'] as string);
      }
      data.persons = [];
      for (const skill of data.refereeSkills) {
        maps.refereeSkills.set(skill['id'] as string, skill['id'] as string);
      }
      data.refereeSkills = [];
    } else {
      data.lices = await this.licesForAnotherEvent(data, options.targetEventId);
    }
    data.tournaments = [
      this.cleanRow({
        ...sourceTournament,
        id: restoredTournamentId,
        event_id: options.targetEventId,
        slug: restoredSlug,
        name: `${sourceTournament['name'] as string} (restored)`,
        status: 'draft',
        created_at: undefined,
        updated_at: undefined,
      }),
    ];

    const sourceOrgId = archive.data.events?.[0]?.['organization_id'] as string | undefined;
    const targetOrgId = String(targetEvent['organization_id']);
    const crossOrg = sourceOrgId !== undefined && sourceOrgId !== targetOrgId;
    await this.assertRestoredRulesets(data, targetOrgId, userId);
    const droppedPins = await dropRestoredPins(this.supabase, data, targetOrgId);
    const imagesKept = await this.insertMappedTables(data, maps, {
      targetEventId: options.targetEventId,
      targetTournamentId: restoredTournamentId,
      crossOrg,
      boutsWithoutCopies: carriesBoutsWithoutCopies(archive.data),
      images,
    });
    await this.auditRestore(
      userId,
      'tournament',
      sourceTournament['id'] as string,
      restoredTournamentId,
    );
    return {
      scope: 'tournament',
      restoredTournamentId,
      restoredSlug,
      counts: this.countArchiveRows(archive),
      ...droppedPins,
      imagesKept,
      // A Tournament restores into an Event that exists: its zone is not touched.
      timezoneReset: false,
    };
  }

  /** Writes the rows of a restore; returns how many images kept their old link (ruling 408). */
  private async insertMappedTables(data: ArchiveTables, maps: IdMaps, targets: RestoreTargets) {
    // EVERY id map complete before ANY row is remapped.
    //
    // The pre-seed used to run per-table inside the insert loop below, which
    // made a table's ids resolvable only from its own pass onward — fine for an
    // intra-table self-reference like `match_forfeits.parent_forfeit_id`, but it
    // left every FORWARD reference unresolvable. `phases.config_json.bronzeSlotId`
    // holds a `bracket_slots.id`, and bracket_slots is inserted after phases, so
    // it could not be remapped at all and the restored phase pointed at the
    // SOURCE event's slot.
    //
    // Hoisting is free: pre-seeding only mints ids, it inserts nothing. The
    // `!map.has` guard is what keeps it non-destructive — `restoreTournamentCopy`
    // pre-points `maps.tournaments` at the target before calling in, and that
    // must survive.
    for (const table of INSERT_ORDER) {
      const rows = data[TABLE_TO_ARCHIVE_KEY[table]];
      if (rows.length === 0) continue;
      const map = idMapForTable(table, maps);
      for (const row of rows) {
        const rowId = row['id'];
        if (typeof rowId === 'string' && !map.has(rowId)) map.set(rowId, randomUUID());
      }
    }
    const imagesKept = await this.storeImages(data, maps, targets.images ?? []);

    // What an older archive lacks, on its own ids, before they are remapped: what a Fighter's status
    // is worked out from (0240), a Swiss withdrawal's kind (0243), when a reserve closed a forfeit (0295).
    const restoredAt = new Date().toISOString();
    Object.assign(data, withFighterStatusCauses(data, restoredAt), withSwissWithdrawalKind(data));
    Object.assign(data, withReplacedForfeits(data, restoredAt));
    Object.assign(data, withKnownGender(data), withKnownTournaments(data));

    for (const table of INSERT_ORDER) {
      const key = TABLE_TO_ARCHIVE_KEY[table];
      if (table === 'matches' && targets.boutsWithoutCopies) {
        // The restored Tournament of a bout, as `remapRow` maps its phase's.
        const restored = (id: string) => maps.tournaments.get(id) ?? targets.targetTournamentId;
        data.matches = await boutsWithTheirCopies(this.supabase.service, data, restored);
      }
      const rows = data[key];
      if (rows.length === 0) continue;
      const mapped = rows
        .map((row) => this.remapRow(table, row, maps, targets))
        .filter((row): row is ArchiveRow => row !== null);
      if (mapped.length === 0) continue;
      await this.insertRows(table, mapped);
    }
    return imagesKept;
  }

  /** The images, each in the copy's own folder, once every id map is complete: `archive-images.ts`. */
  private storeImages(data: ArchiveTables, maps: IdMaps, images: readonly UsableImage[]) {
    const newIdOf = (table: ArchiveTableName, id: string) => idMapForTable(table, maps).get(id);
    return restoreArchiveImages(this.supabase.service.storage, data, newIdOf, images);
  }

  private remapRow(
    table: ArchiveTableName,
    row: ArchiveRow,
    maps: IdMaps,
    targets: RestoreTargets,
  ): ArchiveRow | null {
    const next = { ...row };
    const id = next['id'];
    if (typeof id === 'string') {
      const map = idMapForTable(table, maps);
      if (!map.has(id)) map.set(id, randomUUID());
      next['id'] = map.get(id);
    }
    const crossOrg = targets.crossOrg === true;
    const spec = ARCHIVE_TABLES[table]!;

    // The columns whose meaning is the same on every table.
    for (const [column, { map, target }] of Object.entries(SHARED_FK_COLUMNS)) {
      const fallback =
        target === 'event'
          ? targets.targetEventId
          : target === 'tournament'
            ? targets.targetTournamentId
            : undefined;
      this.mapFk(next, column, maps[map], fallback);
    }

    // …and the ones that only mean something on this table.
    for (const [column, map] of Object.entries(spec.fk ?? {})) {
      this.mapFk(next, column, maps[map]);
    }

    for (const [column, value] of Object.entries(spec.set ?? {})) {
      next[column] = value;
    }
    if (spec.clientUuid === 'fresh') next['client_uuid'] = randomUUID();
    if (spec.clientUuid === 'pair') next['client_uuid'] = pairUuidOf(next['client_uuid'], maps);
    for (const column of spec.skillIdColumns ?? []) {
      next[column] = this.remapSkillId(next[column], maps);
    }

    if (crossOrg && spec.crossOrg) {
      if (spec.crossOrg === 'drop') return null;
      for (const column of spec.crossOrg.null) next[column] = null;
    }

    // Ids the column sweep above cannot see, because they are not top-level
    // strings. Declared per table as `json` paths.
    for (const { path, map } of jsonIdPathsFor(table)) {
      remapJsonIdPath(next, path, jsonIdMap(map, maps));
    }

    return this.cleanRow(next);
  }

  /**
   * The Lices a Tournament copy needs in another event: those of the source event
   * that its bouts sit on, recreated there. Without them every restored bout keeps
   * a Lice of the source event, which migration 0197 refuses after the Tournament,
   * its phases and Pools are already written. Referee duties add none: a Tournament
   * archive keeps only duties scoped to a Pool or a Match, and those carry no Lice
   * (the scope check of migration 0091).
   *
   * A name the target event already uses gets " (restored)", then " (restored 2)"
   * and so on, with any such suffix it already carries dropped first, so a copy of
   * a copy reads "X (restored 2)", not "X (restored) (restored)". The copies sort
   * after the target's own Lices, in source order. Two restores into one event at
   * the same moment can pick the same name; nothing refuses a repeated Lice name.
   */
  private async licesForAnotherEvent(
    data: ArchiveTables,
    targetEventId: string,
  ): Promise<ArchiveRow[]> {
    const used = new Set(
      data.matches
        .map((match) => match['lice_id'])
        .filter((id): id is string => typeof id === 'string'),
    );
    const kept = data.lices
      .filter((lice) => used.has(lice['id'] as string))
      .sort((a, b) => Number(a['sort_order'] ?? 0) - Number(b['sort_order'] ?? 0));
    if (kept.length === 0) return [];

    const existing = await this.listRowsByIds('lices', 'event_id', [targetEventId]);
    const taken = new Set(existing.map((lice) => String(lice['name'])));
    const lastSort = Math.max(-1, ...existing.map((lice) => Number(lice['sort_order'] ?? 0)));
    return kept.map((lice, index) => {
      const name = String(lice['name']);
      const base = name.replace(/ \(restored(?: \d+)?\)$/, '');
      let free = name;
      for (let n = 1; taken.has(free); n++) {
        free = n === 1 ? `${base} (restored)` : `${base} (restored ${n})`;
      }
      taken.add(free);
      return { ...lice, name: free, sort_order: lastSort + 1 + index };
    });
  }

  private remapSkillId(value: unknown, maps: IdMaps): unknown {
    if (typeof value !== 'string') return value;
    return maps.refereeSkills.get(value) ?? value;
  }

  private mapFk(row: ArchiveRow, column: string, map: Map<string, string>, fallback?: string) {
    const value = row[column];
    if (typeof value !== 'string') return;
    row[column] = map.get(value) ?? fallback ?? value;
  }

  private async collectEventTables(
    event: ArchiveRow,
    include: ArchiveInclude,
  ): Promise<ArchiveTables> {
    return this.collectTables('event', event, include, { events: [event] });
  }

  private async collectTournamentTables(
    event: ArchiveRow,
    tournament: ArchiveRow,
    include: ArchiveInclude,
  ): Promise<ArchiveTables> {
    return this.collectTables('tournament', event, include, {
      events: [event],
      tournaments: [tournament],
    });
  }

  /**
   * Gather every table its registry entry says belongs in this scope.
   *
   * Resolution is on demand and memoised, following each rule's `from` edge —
   * NOT the declaration order. The two orders genuinely differ:
   * `registrations.person_id` means persons must be INSERTED before
   * registrations, while a tournament archive finds its persons THROUGH the
   * registrations. One hand-maintained sequence could not satisfy both, and
   * this way neither has to be maintained at all.
   *
   * A table whose rule is `omit`, or whose `include: 'scoring'` is not met,
   * resolves to an empty array without a query — the same as the structure-only
   * branch the collector used to carry.
   */
  private async collectTables(
    scope: ArchiveScope,
    event: ArchiveRow,
    include: ArchiveInclude,
    roots: Partial<Record<ArchiveTableName, ArchiveRow[]>>,
  ): Promise<ArchiveTables> {
    const eventId = event['id'] as string;
    const resolved = new Map<ArchiveTableName, ArchiveRow[]>();
    const resolving = new Set<ArchiveTableName>();

    const context: CollectContext = {
      eventId,
      get tournamentIds() {
        return ids(resolved.get('tournaments') ?? []);
      },
      idsOf: (table) => ids(resolved.get(table as ArchiveTableName) ?? []),
    };

    const resolve = async (table: ArchiveTableName): Promise<ArchiveRow[]> => {
      const cached = resolved.get(table);
      if (cached) return cached;
      // The registry test proves the graph is acyclic; this is what a cycle
      // introduced tomorrow looks like, instead of a hung export.
      if (resolving.has(table)) {
        throw new Error(`Archive collection cycle through ${table}`);
      }
      resolving.add(table);

      const rows = await rowsForRules(
        table,
        collectRuleFor(table, scope),
        { include, eventId, roots, resolve, context },
        {
          listRows: (name, column, value) => this.listRows(name, column, value),
          listRowsByIds: (name, column, values) => this.listRowsByIds(name, column, values),
        },
      );

      resolving.delete(table);
      const kept = withoutPersonal(rows, ARCHIVE_TABLES[table]!.personal);
      resolved.set(table, kept);
      return kept;
    };

    const tables = emptyArchiveTables();
    for (const table of INSERT_ORDER) {
      tables[TABLE_TO_ARCHIVE_KEY[table]] = await resolve(table);
    }
    return tables;
  }

  private buildArchive(
    scope: ArchiveScope,
    event: ArchiveRow,
    tournament: ArchiveRow | null,
    tables: ArchiveTables,
    include: ArchiveInclude,
  ): MyClashArchive {
    return {
      manifest: 'myclash.archive.v1',
      version: 1,
      generatedAt: new Date().toISOString(),
      scope,
      include,
      source: {
        eventId: event['id'] as string,
        eventSlug: event['slug'] as string,
        eventName: event['name'] as string,
        eventStatus: event['status'] as string,
        ...(tournament
          ? {
              tournamentId: tournament['id'] as string,
              tournamentSlug: tournament['slug'] as string,
              tournamentName: tournament['name'] as string,
              tournamentStatus: tournament['status'] as string,
            }
          : {}),
      },
      data: tables,
      reports: {
        tournaments:
          include === 'scoring'
            ? tables.tournaments.map((row) => buildTournamentReports(row, tables))
            : [],
      },
    };
  }

  private parseArchive(buffer: Buffer): { archive: MyClashArchive; entries: Map<string, Buffer> } {
    const { parsed, entries } = readArchiveFile(buffer);
    if (!isArchive(parsed)) {
      throw new BadRequestException('Unsupported archive format.');
    }
    return { archive: parsed, entries };
  }

  private countArchiveRows(archive: MyClashArchive): Record<string, number> {
    const tables = normalizeArchiveTables(archive.data);
    return Object.fromEntries(
      Object.entries(tables).map(([key, rows]) => [key, Array.isArray(rows) ? rows.length : 0]),
    );
  }

  private async getRequiredRow(
    table: 'events' | 'tournaments',
    id: string,
    label: string,
  ): Promise<ArchiveRow> {
    const { data, error } = await this.db().from(table).select('*').eq('id', id).maybeSingle();
    if (error) throw databaseFailed(`the read of ${table}`, error);
    if (!data) throw new NotFoundException(`${label} ${id} not found`);
    return data;
  }

  private async listRows(
    table: ArchiveTableName,
    column: string,
    value: unknown,
  ): Promise<ArchiveRow[]> {
    return this.listRowsByIds(table, column, [value]);
  }

  private async listRowsByIds(
    table: ArchiveTableName,
    column: string,
    values: unknown[],
  ): Promise<ArchiveRow[]> {
    return readArchivedRows((name) => this.db().from(name), table, column, values);
  }

  /**
   * A kind trigger's refusal (an entrant or a phase the Tournament's kind does not take) is the
   * named 409 the doors answer, not the trigger's raw text. So is the copy's web address, taken by
   * another save after `uniqueEventSlug` read it free: the create's 409 (ruling 1052).
   */
  private async insertRows(table: ArchiveTableName, rows: ArchiveRow[]): Promise<void> {
    const { error } = await this.db().from(table).insert(rows).select('*');
    if (error && table === 'events') {
      const [copy] = rows as [{ slug: string; organization_id: string }];
      throw await eventWriteRefusal(this.supabase.service, error, copy.slug, copy.organization_id);
    }
    if (error) throw entrantKindRefusal(error) ?? databaseFailed(`the write of ${table}`, error);
    await dropRestoredNameArrivals(this.supabase.service, table, rows);
  }

  /**
   * The copy's web address: the source's with `suffix`, within the cap, free across MyClash
   * (ruling 1052), else the first free of the suggestion rule's candidates.
   */
  private async uniqueEventSlug(sourceSlug: string, suffix: string): Promise<string> {
    const desired = eventSlugWithSuffix(eventSlugFromName(sourceSlug), suffix);
    const free = await freeEventSlug(this.supabase.service, [
      desired,
      ...eventSlugCandidates(desired, null),
    ]);
    if (!free) throw new ConflictException('Could not find an available restored slug.');
    return free;
  }

  private async uniqueTournamentSlug(eventId: string, desired: string): Promise<string> {
    return this.uniqueSlug('tournaments', 'event_id', eventId, desired);
  }

  private async uniqueSlug(
    table: string,
    scopeColumn: string,
    scopeId: string,
    desired: string,
  ): Promise<string> {
    let candidate = desired
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-+/g, '-');
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const { data, error } = await this.db()
        .from(table)
        .select('id')
        .eq(scopeColumn, scopeId)
        .eq('slug', candidate)
        .maybeSingle();
      if (error) throw databaseFailed(`the read of ${table}`, error);
      if (!data) return candidate;
      candidate = `${desired}-${attempt + 1}`;
    }
    throw new ConflictException('Could not find an available restored slug.');
  }

  private async auditRestore(
    userId: string,
    scope: ArchiveScope,
    sourceId: string,
    restoredId: string,
  ): Promise<void> {
    // `this.db()` rather than supabase.service: restore runs against a caller-
    // supplied client so a dry run can be pointed at a scratch database.
    await insertAuditLog(this.db(), {
      actorUserId: userId,
      action: `archive_restore_${scope}`,
      entityType: scope,
      entityId: restoredId,
      payload: { sourceId, restoredId, mode: 'copy' },
    });
  }

  private cleanRow(row: ArchiveRow): ArchiveRow {
    return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined));
  }

  private db(): DbClient {
    return this.supabase.service as unknown as DbClient;
  }
}

/**
 * The per-restore id maps. Every named member is declared in `ID_MAP_NAMES`;
 * `generic` holds the fallback per-table maps for ids nothing else references,
 * which must still be regenerated to avoid PK collisions on a same-DB restore.
 * `pairClientUuids` maps a source pair's `client_uuid` to the copy's (`clientUuid: 'pair'`).
 */
type IdMaps = Record<IdMapName, Map<string, string>> & {
  generic: Map<string, Map<string, string>>;
  pairClientUuids: Map<string, string>;
};

function createIdMaps(): IdMaps {
  return {
    ...(Object.fromEntries(ID_MAP_NAMES.map((name) => [name, new Map<string, string>()])) as Record<
      IdMapName,
      Map<string, string>
    >),
    generic: new Map(),
    pairClientUuids: new Map(),
  };
}

/** The copy's `client_uuid` of a source pair: one new value per source value, for all its rows. */
function pairUuidOf(source: unknown, maps: IdMaps): unknown {
  if (typeof source !== 'string') return source;
  if (!maps.pairClientUuids.has(source)) maps.pairClientUuids.set(source, randomUUID());
  return maps.pairClientUuids.get(source);
}

function jsonIdMap(name: IdMapName, maps: IdMaps): Map<string, string> {
  return maps[name];
}

/**
 * The id map for a table's own primary key.
 *
 * A named map when another table's FK points at this id, otherwise a lazily
 * created per-table map — so EVERY id-bearing row gets a fresh id on restore,
 * whether or not anything needs to find it again. Which tables earn a name is
 * declared once, in the registry.
 */
function idMapForTable(table: ArchiveTableName, maps: IdMaps): Map<string, string> {
  const named = idMapNameForTable(table);
  if (named) return maps[named];
  let generic = maps.generic.get(table);
  if (!generic) {
    generic = new Map();
    maps.generic.set(table, generic);
  }
  return generic;
}

/**
 * Every table the archive format knows, and only those: a file from an older schema may carry one
 * that has since gone (`personPrivacy`, 0211), which neither the restore nor its preview reads.
 */
function normalizeArchiveTables(
  data: MyClashArchive['data'] | Partial<ArchiveTables>,
): ArchiveTables {
  const tables = emptyArchiveTables();
  for (const [key, value] of Object.entries(data)) {
    if (Object.hasOwn(tables, key)) {
      (tables as Record<string, ArchiveRow[]>)[key] = Array.isArray(value) ? [...value] : [];
    }
  }
  return tables;
}

export interface RuleEnv {
  include: ArchiveInclude;
  eventId: string;
  roots: Partial<Record<ArchiveTableName, ArchiveRow[]>>;
  resolve: (table: ArchiveTableName) => Promise<ArchiveRow[]>;
  context: CollectContext;
}

/** The two reads a rule makes; the service passes its own, a test passes a made-up database. */
export interface RuleFetchers {
  listRows: (table: ArchiveTableName, column: string, value: unknown) => Promise<ArchiveRow[]>;
  listRowsByIds: (
    table: ArchiveTableName,
    column: string,
    values: unknown[],
  ) => Promise<ArchiveRow[]>;
}

/**
 * The rows a scope's rule(s) collect for `table`. A list is read rule by rule and merged, one row
 * per `id` (the first rule to find a row keeps it); a single rule returns its rows as they came.
 */
export async function rowsForRules(
  table: ArchiveTableName,
  rules: CollectRules | 'omit',
  env: RuleEnv,
  fetch: RuleFetchers,
): Promise<ArchiveRow[]> {
  if (!Array.isArray(rules)) return rowsForRule(table, rules as CollectRule | 'omit', env, fetch);
  const merged = new Map<unknown, ArchiveRow>();
  for (const rule of rules as readonly CollectRule[]) {
    for (const row of await rowsForRule(table, rule, env, fetch)) {
      if (!merged.has(row['id'])) merged.set(row['id'], row);
    }
  }
  return [...merged.values()];
}

async function rowsForRule(
  table: ArchiveTableName,
  rule: CollectRule | 'omit',
  env: RuleEnv,
  fetch: RuleFetchers,
): Promise<ArchiveRow[]> {
  if (rule === 'omit') return [];
  if (rule.include === 'scoring' && env.include !== 'scoring') return [];

  let rows: ArchiveRow[];
  if (rule.from === 'root') {
    rows = env.roots[table] ?? [];
  } else if (rule.from === 'event') {
    rows = await fetch.listRows(table, 'event_id', env.eventId);
  } else {
    const parents = await env.resolve(rule.from as ArchiveTableName);
    rows = await fetch.listRowsByIds(table, rule.local!, idsByColumn(parents, rule.parent ?? 'id'));
  }

  if (!rule.filter) return rows;
  for (const need of rule.needs ?? []) await env.resolve(need as ArchiveTableName);
  return rows.filter((row) => rule.filter!(row, env.context));
}

function ids(rows: ArchiveRow[]): string[] {
  return idsByColumn(rows, 'id');
}

function idsByColumn(rows: ArchiveRow[], column: string): string[] {
  return rows
    .map((row) => row[column])
    .filter((value): value is string => typeof value === 'string');
}

/** The rows without the table's personal columns (`TableSpec.personal`, ruling 549). */
function withoutPersonal(
  rows: ArchiveRow[],
  personal: readonly string[] | undefined,
): ArchiveRow[] {
  if (!personal?.length) return rows;
  return rows.map((row) =>
    Object.fromEntries(Object.entries(row).filter(([column]) => !personal.includes(column))),
  );
}

function isArchive(value: unknown): value is MyClashArchive {
  const candidate = value as Partial<MyClashArchive>;
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    candidate.manifest === 'myclash.archive.v1' &&
    candidate.version === 1 &&
    (candidate.scope === 'event' || candidate.scope === 'tournament') &&
    (candidate.include === 'structure' || candidate.include === 'scoring') &&
    typeof candidate.source === 'object' &&
    candidate.source !== null &&
    typeof candidate.data === 'object' &&
    candidate.data !== null
  );
}
