import { slugFromName } from '@myclash/types';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PROFILE_NOT_LIVE_CODE } from '@myclash/types/profile-not-live';
import type { GenderCategory } from '@myclash/types/gender';
import type {
  ClubResolution,
  CsvImportEntries,
  CsvImportReport,
  DraftReport,
  GlobalPersonCandidate,
  ImportDecision,
  IdentityMintReason,
  ImportPreviewResponse,
  Person,
  PersonCreated,
  PreviewRow,
} from '@myclash/types';
import { databaseReason, logReason } from '../../common/log-reason';
import { SupabaseService } from '../supabase/supabase.service';
import { freeRowOfAnotherAddress, syncRowsOfClaimedProfile } from '../auth/claimed-person-sync';
import { applyReachable } from '../fighters/directory-predicate';
import { isLiveProfile, pickedProfileGone } from '../fighters/live-profile';
import { GlobalPersonResolverService } from '../identity/global-person-resolver.service';
import { storedHemaRatingsId } from '../identity/hema-ratings-number';
import { sameName } from '../identity/same-name';
import { replaceFighterWeaponsFromCell } from '../fighters/weapon-import.util';
import { personDeleteRefusal, personInTeamRefusal } from '../teams/person-team-seats';
import { PERSON_SELECT, PERSON_SELECT_WITHOUT_CONTACT } from './person-select';
import { CsvImportService } from './csv-import.service';
import { EVENT_IMPORT_COLUMNS } from './csv-columns';
import type { CsvRow } from './csv-import.service';
import { clubNameKey, resolveOrCreateClubByName } from './club-by-name';
import { detectDuplicate, importDuplicateReason, personNameKey } from './duplicate-guard';
import { readEventRoster, type RosterRow } from './event-roster';
import {
  importReportOf,
  peopleReportOf,
  rowsOfPeople,
  type PersonToAdd,
  type RosterLine,
  type RowDone,
  type RowOutcome,
  type RowPick,
  type RowSource,
  peopleOnRoster,
} from './roster-rows';
import type { ImportedPerson } from './import-entries.service';
import type { CreatePersonDto, UpdatePersonDto } from './dto/persons.dto';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';

/** The database sorts text under ICU `fr-FR` (`infra/docker-compose.prod.yml`): so does the list. */
const NAME_ORDER = new Intl.Collator('fr-FR');

/** A profile as the import's matcher reads it. */
type GlobalPersonRow = {
  id: string;
  given_name: string;
  family_name: string;
  display_name: string;
  clubs: { name: string; abbreviation: string | null } | null;
};

/** The clubs the import would make, each once: twelve people of one new club name it twelve times. */
function newClubNames(rows: readonly PreviewRow[]): string[] {
  const named = new Map<string, string>();
  for (const { clubResolution } of rows) {
    if (clubResolution?.confidence !== 'new') continue;
    const key = clubNameKey(clubResolution.resolvedName);
    if (!named.has(key)) named.set(key, clubResolution.resolvedName);
  }
  return [...named.values()];
}

@Injectable()
export class PersonsService {
  private readonly logger = new Logger(PersonsService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly csv: CsvImportService,
    private readonly config: ConfigService,
    private readonly globalPersonResolver: GlobalPersonResolverService,
  ) {}

  // ── List ────────────────────────────────────────────────────────────────────

  /**
   * Everybody on the Event, by family name, then given name. Read whole, by id: one read can stop at
   * 1000 people. `contact`: whether the caller may read the contact fields (`mayReadContactFields`).
   */
  async listPersons(eventId: string, contact: boolean): Promise<Person[]> {
    const columns = contact ? PERSON_SELECT : PERSON_SELECT_WITHOUT_CONTACT;
    const rows = await readEveryRowOfListOrFault('the read of persons', [eventId], (ids) =>
      this.supabase.service.from('persons').select(columns).in('event_id', ids),
    );
    return rows
      .map((row) => this.mapPerson(row))
      .sort(
        (a, b) =>
          NAME_ORDER.compare(a.familyName, b.familyName) ||
          NAME_ORDER.compare(a.givenName, b.givenName),
      );
  }

  // ── Get one ─────────────────────────────────────────────────────────────────

  /** `contact`: as `listPersons`. */
  async getPerson(personId: string, contact: boolean): Promise<Person> {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select(contact ? PERSON_SELECT : PERSON_SELECT_WITHOUT_CONTACT)
      .eq('id', personId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of persons', error);
    if (!data) throw new NotFoundException(`Person ${personId} not found`);
    return this.mapPerson(data as unknown as Record<string, unknown>);
  }

  // ── Identity resolver ───────────────────────────────────────────────────────

  /**
   * Resolve a Supabase auth user_id to the matching global_persons.id, or null
   * if the user has not claimed any global person yet. Used by handlers that
   * start from a JWT (e.g. /my-schedule, fetchRefereeAssignments, notification
   * dispatch) to look up the canonical referee identity once per request.
   *
   * Backed by the partial UNIQUE index on global_persons.claimed_by_user_id
   * (migration 0063), so the lookup is deterministic.
   */
  async resolvePersonIdFromUserId(userId: string): Promise<string | null> {
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('id')
      .eq('claimed_by_user_id', userId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of global_persons', error);
    return (data as { id: string } | null)?.id ?? null;
  }

  // ── Create ──────────────────────────────────────────────────────────────────

  async createPerson(
    eventId: string,
    dto: CreatePersonDto,
    createdByUserId: string,
  ): Promise<PersonCreated> {
    // The profile the organiser picked, live still: before anything is written, a new Club too.
    let globalPersonId = dto.globalPersonId ?? null;
    if (globalPersonId && !(await isLiveProfile(this.supabase.service, globalPersonId))) {
      throw pickedProfileGone();
    }

    const email = dto.email ? dto.email.toLowerCase().trim() : null;

    // Same rule as the CSV import, shared in duplicate-guard.ts: the email
    // decides when there is one, the name only when there is not. Before this,
    // the import caught a repeated name and the manual add did not, so the same
    // organizer typing the same email-less fighter twice got two roster rows.
    //
    // `.limit(1)` on a list, never `.maybeSingle()` — maybeSingle NULLS its data
    // on multiple rows, so the name lookup (which can legitimately match several
    // people) would report "no duplicate" precisely when there are the most.
    const emailMatch = email ? await this.rosterMatchesEmail(eventId, email) : false;
    const nameMatch = email
      ? false
      : await this.rosterMatchesName(eventId, dto.givenName, dto.familyName);

    switch (detectDuplicate({ hasEmail: email !== null, emailMatch, nameMatch })) {
      case 'email':
        throw new ConflictException(
          `A person with email ${this.csv.maskEmail(email as string)} already exists in this event`,
        );
      case 'name':
        // A name match is a suspicion, not a fact — two real fighters can share
        // a name, and with no email there is nothing else to tell them apart.
        // So this is overridable: the client re-sends with allowDuplicateName
        // once the organizer confirms. `details.resolution` is how it knows the
        // conflict is resolvable (the exception filter preserves extra keys).
        if (!dto.allowDuplicateName) {
          throw new ConflictException({
            message: `${dto.givenName} ${dto.familyName} is already on this event's roster with no email. Add them anyway?`,
            resolution: 'allowDuplicateName',
          });
        }
        break;
      default:
        break;
    }

    // Reject re-linking the same global profile to an event row twice. The
    // organizer UI greys this out preemptively; this is the server-side
    // backstop against direct API calls.
    if (globalPersonId) {
      // `.limit(1)`, as the two matches above: two rows of one profile are a duplicate too.
      const { data: dupes, error: dupesError } = await this.supabase.service
        .from('persons')
        .select('id')
        .eq('event_id', eventId)
        .eq('global_person_id', globalPersonId)
        .limit(1);
      if (dupesError) throw databaseFailed('the read of persons', dupesError);

      if (dupes && dupes.length > 0) {
        throw new ConflictException(
          'This global profile is already linked to a participant in this event.',
        );
      }
    }

    // Inline "Create new club" support. When the organizer accepted the
    // "+ Create new club X" dropdown row in the add-participant modal,
    // the client sends `newClubName` instead of `clubId`. Resolve it to
    // a real id (creating an unverified club if needed) after every check
    // above, so that an add they refuse leaves no Club nobody is in. clubId
    // wins if both are set — DTO validation rejects that combination, but
    // the service is defensive. The resolver below needs the Club's id, so
    // a failed step after this one (a resolver read, the insert) leaves the
    // new Club; a retry finds it by name and uses it, so no second is made.
    let resolvedClubId = dto.clubId ?? null;
    if (!resolvedClubId && dto.newClubName) {
      const club = await resolveOrCreateClubByName(this.supabase.service, dto.newClubName);
      resolvedClubId = club?.id ?? null;
    }

    // Resolve a global_persons row for every participant. Either the
    // caller supplied one (UI explicit link), or we match against
    // existing global identities (the resolver's tiers, all of which
    // ask for the name). No confident match → create a fresh global row.
    // This is the canonical entry point: every persons row gets a
    // global_person_id, no exceptions, so downstream features (referees,
    // ratings, cross-event aggregation) never have to handle a null.
    //
    // An explicit link from the UI mints nothing by definition, so only the
    // resolver branch can raise the alarm.
    let mintedIdentity: IdentityMintReason | null = null;
    // A profile the resolver just made has the add's Club (none): its Club is not read, so a
    // failed read never leaves a new profile with no row (it cannot be read before: the resolver
    // names the profile).
    let profileMade = false;
    if (!globalPersonId) {
      const resolved = await this.globalPersonResolver.resolveOrCreateGlobalPerson({
        givenName: dto.givenName,
        familyName: dto.familyName,
        clubId: resolvedClubId,
        hemaRatingsId: dto.hemaRatingsId ?? null,
        dateOfBirth: dto.dateOfBirth ?? null,
        email,
      });
      globalPersonId = resolved.id;
      mintedIdentity = resolved.mintReason;
      profileMade = resolved.created;
    }

    // If the caller didn't supply a club, inherit it from the linked
    // global profile. Keeps persons.club_id and global_persons.club_id
    // in sync at insert time so the tournament-query views can drop
    // the local/global COALESCE on every read. NULL stays NULL —
    // independent / unaffiliated fighters are a real domain case.
    if (!resolvedClubId && !profileMade) {
      const { data: gp, error: gpError } = await this.supabase.service
        .from('global_persons')
        .select('club_id')
        .eq('id', globalPersonId)
        .maybeSingle();
      // Read as "no Club", the row was saved without its profile's Club.
      if (gpError) throw databaseFailed('the read of global_persons', gpError);
      resolvedClubId = (gp as { club_id: string | null } | null)?.club_id ?? null;
    }

    const { data, error } = await this.supabase.service
      .from('persons')
      .insert({
        event_id: eventId,
        given_name: dto.givenName.trim(),
        family_name: dto.familyName.trim(),
        email,
        club_id: resolvedClubId,
        hema_ratings_id: dto.hemaRatingsId ?? null,
        date_of_birth: dto.dateOfBirth ?? null,
        gender_category: dto.genderCategory ?? null,
        notes: dto.notes ?? null,
        global_person_id: globalPersonId,
        claim_status: 'unclaimed',
        created_by_user_id: createdByUserId,
      })
      .select(PERSON_SELECT)
      .single();

    if (error) throw databaseFailed('the write of persons', error);
    return { ...(await this.savedRow(data as Record<string, unknown>)), mintedIdentity };
  }

  // ── Update ──────────────────────────────────────────────────────────────────

  async updatePerson(personId: string, dto: UpdatePersonDto): Promise<Person> {
    const updates: Record<string, unknown> = {};
    if (dto.givenName !== undefined) updates['given_name'] = dto.givenName.trim();
    if (dto.familyName !== undefined) updates['family_name'] = dto.familyName.trim();
    if (dto.email !== undefined)
      updates['email'] = dto.email ? dto.email.toLowerCase().trim() : null;
    if (dto.clubId !== undefined) updates['club_id'] = dto.clubId;
    if (dto.hemaRatingsId !== undefined) updates['hema_ratings_id'] = dto.hemaRatingsId;
    if (dto.dateOfBirth !== undefined) updates['date_of_birth'] = dto.dateOfBirth;
    if (dto.genderCategory !== undefined) updates['gender_category'] = dto.genderCategory;
    if (dto.notes !== undefined) updates['notes'] = dto.notes;
    updates['updated_at'] = new Date().toISOString();

    const { data, error } = await this.supabase.service
      .from('persons')
      .update(updates)
      .eq('id', personId)
      .select(PERSON_SELECT)
      .single();

    if (error) throw databaseFailed('the write of persons', error);
    if (!data) throw new NotFoundException(`Person ${personId} not found`);
    // An edit may leave the row with an address that is not its holder's: asked before the sync.
    await freeRowOfAnotherAddress({ supabase: this.supabase, logger: this.logger }, data);
    return this.savedRow(data as Record<string, unknown>);
  }

  // ── Delete ──────────────────────────────────────────────────────────────────

  /** `eventId` is the Person's own Event: a refusal names teams of that Event only. */
  async deletePerson(personId: string, eventId: string): Promise<void> {
    const db = this.supabase.service;
    const { data: regs, error: regsError } = await db
      .from('registrations')
      .select('id')
      .eq('person_id', personId)
      .limit(1);
    // A failed read is no answer: deleting on it could take a Person who has Registrations.
    if (regsError) throw databaseFailed('the read of registrations', regsError);

    if (regs && regs.length > 0) {
      throw new BadRequestException(
        'Cannot delete a person who has tournament registrations. Withdraw them first.',
      );
    }

    // On a team: refused by name (ruling 1107). A force delete empties the seat.
    const inTeam = await personInTeamRefusal(db, personId, eventId);
    if (inTeam) throw inTeam;

    const { error } = await db.from('persons').delete().eq('id', personId);
    if (error) throw await personDeleteRefusal(db, personId, eventId, error);
  }

  // ── Import preview (dry run) ─────────────────────────────────────────────────

  async previewImport(
    eventId: string,
    buffer: Buffer,
    /** The names of the file's Tournament column that the Event has not (UX U21). */
    unknownNames: (cells: Array<string | undefined>) => Promise<string[]> = async () => [],
  ): Promise<ImportPreviewResponse> {
    const { rows, invalid, unknownColumns, columns } = this.csv.parse(buffer, EVENT_IMPORT_COLUMNS);

    const existingPersons = await readEventRoster(this.supabase.service, eventId);
    const existingByEmail = this.indexByEmail(existingPersons);
    const existingByName = this.indexByName(existingPersons);

    const previewRows: PreviewRow[] = invalid.map(({ index, line, reason, value }) => ({
      index,
      line,
      givenName: '',
      familyName: '',
      status: 'invalid',
      reason,
      value,
      defaultAction: 'create_new',
    }));

    // Intra-batch tracking (no DB writes): the rows of this file read so far.
    const earlierRows = { emails: new Set<string>(), names: new Set<string>() };

    for (const row of rows) {
      const nameKey = personNameKey(row.given_name, row.family_name);
      const emailKey = row.email?.toLowerCase();

      // Shared rule (duplicate-guard.ts): the email decides when there is one,
      // the name only when there is not, against the roster and then the rows
      // earlier in this same file, so a CSV that repeats someone self-detects.
      const roster = { emails: existingByEmail, names: existingByName };
      const reason = importDuplicateReason(emailKey, nameKey, roster, earlierRows);

      if (reason) {
        previewRows.push({
          index: row.index,
          line: row.line,
          givenName: row.given_name,
          familyName: row.family_name,
          email: row.email,
          status: 'duplicate',
          reason,
          defaultAction: 'create_new',
        });
        continue;
      }

      // Club resolution (read-only: no DB writes during preview)
      const clubResolution =
        row.club || row.club_abv
          ? await this.resolveClubPreview(row.club, row.club_abv, row.club_city)
          : undefined;

      // Global person match — the HEMA Ratings ID of a profile of the same name
      // takes priority over name fuzz when the CSV row carries one.
      const globalPersonMatch = await this.findGlobalPersonMatch(
        row.given_name,
        row.family_name,
        row.hema_ratings_id ?? null,
      );

      previewRows.push({
        index: row.index,
        line: row.line,
        givenName: row.given_name,
        familyName: row.family_name,
        email: row.email,
        status: 'ok',
        clubResolution,
        globalPersonMatch: globalPersonMatch ?? undefined,
        defaultAction: globalPersonMatch ? 'link' : 'create_new',
      });

      if (emailKey) earlierRows.emails.add(emailKey);
      earlierRows.names.add(nameKey);
    }

    const okRows = previewRows.filter((r) => r.status === 'ok');
    const toLink = okRows.filter((r) => r.defaultAction === 'link').length;

    return {
      summary: {
        toCreate: okRows.length - toLink,
        toLink,
        duplicates: previewRows.filter((r) => r.status === 'duplicate').length,
        invalid: previewRows.filter((r) => r.status === 'invalid').length,
      },
      newClubs: newClubNames(okRows),
      unknownColumns,
      namesTournaments: columns.includes('tournaments'),
      unknownTournaments: await unknownNames(rows.map((row) => row.tournaments)),
      rows: previewRows,
    };
  }

  // ── Import commit ────────────────────────────────────────────────────────────

  async importCsv(
    eventId: string,
    buffer: Buffer,
    createdByUserId: string,
    decisions: ImportDecision[] = [],
    /** Enters the people of the file in Tournaments, once the roster is written (UX U21). */
    enter?: (people: ImportedPerson[], byColumn: boolean) => Promise<CsvImportEntries>,
  ): Promise<CsvImportReport> {
    const { rows, invalid, columns } = this.csv.parse(buffer, EVENT_IMPORT_COLUMNS);
    // Index decisions by row index for O(1) lookup
    const decisionByIndex = new Map(decisions.map((d) => [d.rowIndex, d]));
    const newClubs: string[] = [];
    const done = await this.saveRows(eventId, rows, createdByUserId, {
      place: (row) => `import: row on line ${row.line}`,
      pick: (row) => this.pickedFor(row, decisionByIndex.get(row.index)),
      clubOf: async (row) =>
        row.club || row.club_abv
          ? this.resolveOrCreateClub(row.club, row.club_abv, row.club_city, newClubs)
          : null,
    });
    const entries = await enter?.(peopleOnRoster(done), columns.includes('tournaments'));
    return importReportOf(
      invalid,
      done,
      newClubs,
      (email) => this.csv.maskEmail(email),
      entries ?? { entered: [], notEntered: [] },
    );
  }

  /**
   * People given as a list, not a file: the people Claude adds (slice S6, ruling 1061). Each goes
   * the import's way, row by row: one already on the Event, or given twice, is skipped, and one
   * that cannot be saved never stops the rest. Two things differ. A Club is the manual add's: the
   * one of that name, else a new one to review, never a look-alike (ruling 1061.4). And the report
   * names people only: never an address.
   *
   * It asks no role: the caller has (the draft engine's admin bar, `assertDraftAccess`).
   */
  async addPeople(
    eventId: string,
    people: readonly PersonToAdd[],
    actorUserId: string,
  ): Promise<DraftReport> {
    const newClubs: string[] = [];
    const done = await this.saveRows(eventId, rowsOfPeople(people), actorUserId, {
      place: (row) => `people draft: person ${row.line} of the list`,
      pick: async () => ({ linkTo: null }),
      clubOf: async (row) => {
        if (!row.club) return null;
        const club = await resolveOrCreateClubByName(this.supabase.service, row.club);
        if (club?.created) newClubs.push(row.club);
        return club?.id ?? null;
      },
    });
    return peopleReportOf(done, newClubs);
  }

  // ── The one row loop ─────────────────────────────────────────────────────────

  /**
   * Writes `rows` on the Event's roster, one by one, and says what it did with each. A person the
   * roster or an earlier row holds is skipped (`importDuplicateReason`). Once the roster is read,
   * nothing thrown leaves this loop: whatever stops one row, a database fault or a 404, makes it
   * "not saved", logged by its place and never its name, and the next row goes on. A new import or
   * a new draft then offers that person again.
   */
  private async saveRows(
    eventId: string,
    rows: readonly RosterLine[],
    actorUserId: string,
    source: RowSource,
  ): Promise<RowDone[]> {
    const existingPersons = await readEventRoster(this.supabase.service, eventId);
    const existingByEmail = this.indexByEmail(existingPersons);
    const existingByName = this.indexByName(existingPersons);
    const roster = { emails: existingByEmail, names: existingByName };
    // The rows saved so far: a repeat of one is skipped too.
    const earlierRows = { emails: new Set<string>(), names: new Set<string>() };
    /** Who each saved row became: a file may name somebody once per Tournament (UX U21). */
    const savedAs = new Map<string, string>();

    const done: RowDone[] = [];
    for (const row of rows) {
      const emailKey = row.email?.toLowerCase();
      const nameKey = personNameKey(row.given_name, row.family_name);
      const reason = importDuplicateReason(emailKey, nameKey, roster, earlierRows);
      if (reason) {
        const ep = emailKey ? existingByEmail.get(emailKey) : existingByName.get(nameKey);
        const existingEmail = ep?.email ?? null;
        const personId = ep?.id ?? savedAs.get(emailKey ?? nameKey) ?? null;
        done.push({ row, outcome: { kind: 'duplicate', reason, existingEmail, personId } });
        continue;
      }
      const outcome = await this.saveRow(eventId, row, actorUserId, source).catch(
        (cause: unknown): RowOutcome => {
          this.logger.warn(`${source.place(row)} not saved: ${logReason(cause)}`);
          return { kind: 'refused', reason: 'not_saved' };
        },
      );
      if (outcome.kind === 'saved') {
        if (emailKey) earlierRows.emails.add(emailKey);
        earlierRows.names.add(nameKey);
        if (emailKey) savedAs.set(emailKey, outcome.personId);
        savedAs.set(nameKey, outcome.personId);
      }
      done.push({ row, outcome });
    }
    return done;
  }

  /** One row of `saveRows`: its profile picked and its Club found, then saved, then linked. */
  private async saveRow(
    eventId: string,
    row: RosterLine,
    actorUserId: string,
    source: RowSource,
  ): Promise<RowOutcome> {
    // The profile picked for it is gone: not saved, so that a new import offers the row again.
    const pick = await source.pick(row);
    if (pick === 'gone') return { kind: 'refused', reason: PROFILE_NOT_LIVE_CODE };

    // A failed look for a Club throws: not saved, so that a new import offers the row again.
    const clubs = await this.clubsOfRow(row, pick === 'failed' ? null : pick.linkTo, source);

    const { data: newPerson, error } = await this.supabase.service
      .from('persons')
      .insert({
        event_id: eventId,
        given_name: row.given_name,
        family_name: row.family_name,
        email: row.email?.toLowerCase() ?? null,
        club_id: clubs.clubId,
        hema_ratings_id: row.hema_ratings_id ?? null,
        date_of_birth: row.date_of_birth ?? null,
        gender_category: row.gender_category ?? null,
        notes: row.notes ?? null,
        claim_status: 'unclaimed',
        created_by_user_id: actorUserId,
      })
      .select('id')
      .single();

    if (error) {
      // The organiser reads "not saved" on the row; the log keeps the database's code. Its
      // words can quote the value it refused, a birth date among them (the ops agent reads logs).
      this.logger.warn(`${source.place(row)} not saved: ${databaseReason(error)}`);
      return { kind: 'refused', reason: 'not_saved' };
    }

    const personId = (newPerson as { id: string }).id;
    const minted = await this.giveProfile(personId, row, pick, clubs, source);
    return { kind: 'saved', personId, minted };
  }

  // ── Private helpers ──────────────────────────────────────────────────────────

  /**
   * A roster row just saved, or just linked to its profile: the account that
   * holds the profile takes the row at once when it carries that account's
   * address (operator ruling 199, `syncRowsOfClaimedProfile`).
   */
  private claimForProfileHolder(globalPersonId: string | null): Promise<void> {
    return syncRowsOfClaimedProfile(
      { supabase: this.supabase, logger: this.logger },
      globalPersonId,
    );
  }

  /**
   * The answer to a save. It shows the row as it was written, before the
   * profile's holder took it or its account let it go: the roster page reloads
   * its list.
   */
  private async savedRow(row: Record<string, unknown>): Promise<Person> {
    await this.claimForProfileHolder(row['global_person_id'] as string | null);
    return this.mapPerson(row);
  }

  /** Links an imported row to its profile. A write that failed throws: the row has no profile. */
  private async linkProfile(
    personId: string,
    updates: { global_person_id: string; club_id?: string },
  ): Promise<void> {
    const { error } = await this.supabase.service
      .from('persons')
      .update(updates)
      .eq('id', personId);
    if (error) throw databaseFailed('the write of persons', error);
    await this.claimForProfileHolder(updates.global_person_id);
  }

  /**
   * Is this email already on the event's roster?
   *
   * The address is a pattern to the database: an `_` in it matches any character, so the rows it brings
   * back are compared here. A list, not `.maybeSingle()`, and no limit: it could cut the one row off. One
   * read is enough: the pattern leaves a handful of rows, never the 1000 a read is cut at.
   */
  private async rosterMatchesEmail(eventId: string, email: string): Promise<boolean> {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select('id, email')
      .eq('event_id', eventId)
      .ilike('email', email);
    if (error) throw databaseFailed('the read of persons', error);
    return (data ?? []).some((row) => (row.email as string | null)?.toLowerCase() === email);
  }

  /**
   * Is this name already on the event's roster?
   *
   * Matched on the normalized `personNameKey`, so it has to be done in memory —
   * PostgREST cannot express "lower(given)||' '||lower(family) = x". The roster
   * is one event's people (hundreds, not millions) and this runs once per manual
   * add, which is a human typing.
   */
  private async rosterMatchesName(
    eventId: string,
    givenName: string,
    familyName: string,
  ): Promise<boolean> {
    const key = personNameKey(givenName, familyName);
    const roster = await readEventRoster(this.supabase.service, eventId);
    return roster.some((p) => personNameKey(p.given_name, p.family_name) === key);
  }

  private indexByEmail(persons: readonly RosterRow[]) {
    const map = new Map<
      string,
      { id: string; email: string | null; givenName: string; familyName: string }
    >();
    for (const p of persons) {
      if (p.email)
        map.set(p.email.toLowerCase(), {
          id: p.id,
          email: p.email,
          givenName: p.given_name,
          familyName: p.family_name,
        });
    }
    return map;
  }

  private indexByName(persons: readonly RosterRow[]) {
    const map = new Map<
      string,
      { id: string; email: string | null; givenName: string; familyName: string }
    >();
    for (const p of persons) {
      map.set(personNameKey(p.given_name, p.family_name), {
        id: p.id,
        email: p.email,
        givenName: p.given_name,
        familyName: p.family_name,
      });
    }
    return map;
  }

  /** Read-only club resolution for preview (no DB writes). */
  private async resolveClubPreview(
    clubName?: string,
    clubAbv?: string,
    _clubCity?: string,
  ): Promise<ClubResolution> {
    const searchTerm = clubAbv ?? clubName ?? '';
    const { data: matches, error: matchesError } = await this.supabase.service
      .rpc('find_club_by_name', { search_name: searchTerm, threshold: 0.4 })
      .limit(1);
    if (matchesError) throw databaseFailed('the call of find_club_by_name', matchesError);

    const first = (
      matches as Array<{
        id: string;
        name: string;
        abbreviation: string | null;
        city: string | null;
        match_score: number;
        confidence: string;
      }> | null
    )?.[0];

    if (first) {
      return {
        confidence: first.confidence as ClubResolution['confidence'],
        resolvedName: first.name,
        abbreviation: first.abbreviation ?? undefined,
      };
    }

    // If only abbreviation was provided and no match, fall back to full name search
    if (clubAbv && clubName) {
      const { data: nameMatches, error: nameMatchesError } = await this.supabase.service
        .rpc('find_club_by_name', { search_name: clubName, threshold: 0.4 })
        .limit(1);
      if (nameMatchesError) throw databaseFailed('the call of find_club_by_name', nameMatchesError);
      const nameFirst = (
        nameMatches as Array<{
          id: string;
          name: string;
          abbreviation: string | null;
          match_score: number;
          confidence: string;
        }> | null
      )?.[0];
      if (nameFirst) {
        return {
          confidence: nameFirst.confidence as ClubResolution['confidence'],
          resolvedName: nameFirst.name,
          abbreviation: nameFirst.abbreviation ?? undefined,
        };
      }
    }

    return {
      confidence: 'new',
      resolvedName: clubName ?? clubAbv ?? '',
      abbreviation: clubAbv,
    };
  }

  /**
   * A row's Club, then, for a row linked to a profile and naming no Club, the profile's Club (it
   * goes on the row with the link). Asked before the row is saved. A look that failed throws: read
   * as "no Club", the import made a second one, or saved the row without the profile's.
   */
  private async clubsOfRow(
    row: RosterLine,
    linkTo: string | null,
    source: RowSource,
  ): Promise<{ clubId: string | null; profileClubId: string | null }> {
    const clubId = await source.clubOf(row);
    if (clubId || !linkTo) return { clubId, profileClubId: null };
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('club_id')
      .eq('id', linkTo)
      .maybeSingle();
    if (error) throw databaseFailed('the read of global_persons', error);
    return { clubId, profileClubId: (data as { club_id: string | null } | null)?.club_id ?? null };
  }

  /**
   * CSV-flavoured wrapper: resolves a club name and also records it for the import report. A failed
   * look throws: read as "no such Club", it made a second one. A failed insert of the Club throws
   * too: the row fails, where it was saved with no Club and counted as created.
   */
  private async resolveOrCreateClub(
    clubName: string | undefined,
    clubAbv: string | undefined,
    clubCity: string | undefined,
    newClubs: string[],
  ): Promise<string | null> {
    const searchTerm = clubAbv ?? clubName ?? '';

    const { data: matches, error: lookError } = await this.supabase.service
      .rpc('find_club_by_name', { search_name: searchTerm, threshold: 0.4 })
      .limit(1);
    if (lookError) throw databaseFailed('the call of find_club_by_name', lookError);

    const first = (matches as Array<{ id: string; name: string; confidence: string }> | null)?.[0];
    if (first) return first.id;

    if (clubAbv && clubName) {
      const { data: nameMatches, error: nameError } = await this.supabase.service
        .rpc('find_club_by_name', { search_name: clubName, threshold: 0.4 })
        .limit(1);
      if (nameError) throw databaseFailed('the call of find_club_by_name', nameError);
      const nameFirst = (nameMatches as Array<{ id: string }> | null)?.[0];
      if (nameFirst) return nameFirst.id;
    }

    const name = clubName ?? clubAbv ?? '';
    const slug = slugFromName(name, 50);

    const uniqueSlug = `${slug}-${Date.now().toString(36)}`;

    const { data: newClub, error } = await this.supabase.service
      .from('clubs')
      .insert({
        name,
        slug: uniqueSlug,
        abbreviation: clubAbv?.toUpperCase() ?? null,
        city: clubCity ?? null,
        unverified: 'true',
      })
      .select('id')
      .single();

    // Read as "no Club", the row was saved with none and counted as created: it fails instead.
    if (error) throw databaseFailed('the insert of clubs', error);

    if (!newClubs.includes(name)) newClubs.push(name);

    return (newClub as { id: string }).id;
  }

  /**
   * The profile the preview offers a row: the first candidate (`globalPersonCandidates`). Names that
   * cannot be looked up offer nobody: a row nobody linked asks the resolver at the commit.
   */
  private async findGlobalPersonMatch(
    givenName: string,
    familyName: string,
    hemaRatingsId?: string | null,
  ): Promise<GlobalPersonCandidate | null> {
    const candidates = this.globalPersonCandidates(givenName, familyName, hemaRatingsId);
    const [best] = await candidates.catch((cause: unknown) => {
      this.logger.warn(`import: names not looked up: ${logReason(cause)}`);
      return [];
    });
    return best ? this.hydrateGlobalPersonMatch(best) : null;
  }

  /**
   * The profiles the matcher offers a row: the live profile of its HEMA Ratings ID, when it has the
   * row's name (ruling 1270: the number is public, so another Fighter may have typed it), else every
   * live name match at 0.85 (ruling 1272: an erased profile keeps its name). Names that cannot be
   * looked up throw. The preview offers the first; the commit links a row only to one of these (O7).
   */
  private async globalPersonCandidates(
    givenName: string,
    familyName: string,
    hemaRatingsId?: string | null,
  ): Promise<GlobalPersonRow[]> {
    type GpRow = GlobalPersonRow;
    const SELECT = `
      id,
      given_name,
      family_name,
      display_name,
      clubs ( name, abbreviation )
    `;

    // Tier 1: HEMA Ratings ID. A failed read offers the names instead: a row
    // nobody linked asks the resolver, which reads the number again.
    if (hemaRatingsId) {
      const { data, error } = await applyReachable(
        this.supabase.service
          .from('global_persons')
          .select(SELECT)
          .eq('hema_ratings_id', storedHemaRatingsId(hemaRatingsId)),
      ).limit(1);
      if (error) this.logger.warn(`import: number not looked up: ${databaseReason(error)}`);
      const hit = (data as unknown as GpRow[] | null)?.[0];
      const named = hit && { givenName: hit.given_name, familyName: hit.family_name };
      if (named && sameName(named, { givenName, familyName })) return [hit];
    }

    // Tier 2: name search. The previous implementation issued a bare
    // `.limit(5)` and trusted the JS jaccard filter to pick the match
    // from the first 5 rows — which only worked when the right person
    // happened to be in those 5. For an N-row CSV against an M-row
    // global pool this degenerated to "5 of N link, the rest are
    // misclassified as create_new". Filter by name in SQL so the
    // candidate set actually contains the row we care about.
    const givenLike = `%${givenName.trim()}%`;
    const familyLike = `%${familyName.trim()}%`;
    const named = await applyReachable(
      this.supabase.service
        .from('global_persons')
        .select(SELECT)
        .ilike('given_name', givenLike)
        .ilike('family_name', familyLike),
    ).limit(20);

    if (named.error) throw databaseFailed('the read of global_persons', named.error);
    let data = named.data;

    // Loosened fallback when the joined filter found nothing — the
    // surname alone is more distinctive than the first name and
    // handles minor encoding drift in the given_name column.
    if (!data || data.length === 0) {
      const fallback = await applyReachable(
        this.supabase.service
          .from('global_persons')
          .select(SELECT)
          .ilike('family_name', familyLike),
      ).limit(20);
      if (fallback.error) throw databaseFailed('the read of global_persons', fallback.error);
      data = fallback.data;
    }
    if (!data) return [];

    const threshold = 0.85;

    const fullName = `${givenName} ${familyName}`;
    const normalizedQuery = fullName.toLowerCase().trim();
    return (data as unknown as GpRow[]).filter((gp) => {
      const gpName = `${gp.given_name} ${gp.family_name}`.toLowerCase();
      return this.jaccardSimilarity(normalizedQuery, gpName) >= threshold;
    });
  }

  /**
   * Side-fetch a representative email for a matched `global_persons` row, MASKED:
   * the match may sit on any organisation's roster. Shared by the HEMA-ID and name
   * branches of `findGlobalPersonMatch` so the two paths return identical shapes.
   */
  private async hydrateGlobalPersonMatch(best: {
    id: string;
    display_name: string;
    clubs: { name: string; abbreviation: string | null } | null;
  }): Promise<GlobalPersonCandidate> {
    const { data: linkedPerson, error: linkedPersonError } = await this.supabase.service
      .from('persons')
      .select('email')
      .eq('global_person_id', best.id)
      .not('email', 'is', null)
      .limit(1)
      .maybeSingle();
    if (linkedPersonError) throw databaseFailed('the read of persons', linkedPersonError);

    return {
      id: best.id,
      displayName: best.display_name,
      clubName: best.clubs?.name ?? null,
      abbreviation: best.clubs?.abbreviation ?? null,
      email: this.csv.maskEmail((linkedPerson as { email: string | null } | null)?.email) || null,
    };
  }

  /** Trigram-like Jaccard similarity on character bigrams. */
  private jaccardSimilarity(a: string, b: string): number {
    const bigrams = (s: string) => {
      const set = new Set<string>();
      for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
      return set;
    };
    const setA = bigrams(a);
    const setB = bigrams(b);
    if (setA.size === 0 && setB.size === 0) return 1;
    let intersection = 0;
    for (const bg of setA) if (setB.has(bg)) intersection++;
    return intersection / (setA.size + setB.size - intersection);
  }

  /**
   * The profile of a row just saved. `'failed'`: a read or a write of it failed, so the row is saved
   * without one, and the report names it (operator ruling 1273). One such row must not abort the import.
   * What gives it one later is a Registration (`resolveFighterForRegistration`): a new import skips it.
   */
  private async giveProfile(
    personId: string,
    row: RosterLine,
    pick: RowPick,
    clubs: { clubId: string | null; profileClubId: string | null },
    source: RowSource,
  ): Promise<IdentityMintReason | 'failed' | null> {
    if (pick === 'failed') return 'failed';
    try {
      return await this.applyGlobalPersonDecision(personId, row, pick.linkTo, clubs);
    } catch (cause) {
      const where = `${source.place(row)}: no profile for person ${personId}`;
      this.logger.warn(`${where}: ${logReason(cause)}`);
      return 'failed';
    }
  }

  /**
   * The profile a row's `link` decision gives it, asked before the row is saved. Only one the matcher
   * offers this row now (O7). The id comes from the request: taken as sent, a row was attached to any
   * profile it named, and that profile's holder took the row and its address (`claimForProfileHolder`).
   * Another live one is no link: the row is resolved. `'gone'`: the profile is not live any more, so the
   * row is refused (ruling 1272). `'failed'`: a read failed, so the row is saved with none (ruling 1273).
   */
  private async pickedFor(
    row: RosterLine,
    decision: ImportDecision | undefined,
  ): Promise<RowPick | 'gone'> {
    const picked = decision?.action === 'link' ? decision.globalPersonId : undefined;
    if (!picked) return { linkTo: null };
    try {
      const offered = await this.globalPersonCandidates(
        row.given_name,
        row.family_name,
        row.hema_ratings_id ?? null,
      );
      if (offered.some((candidate) => candidate.id === picked)) return { linkTo: picked };
      if (!(await isLiveProfile(this.supabase.service, picked))) return 'gone';
    } catch (cause) {
      this.logger.warn(`import: no profile for the row on line ${row.line}: ${logReason(cause)}`);
      return 'failed';
    }
    this.logger.warn(
      `import: the row on line ${row.line} asked for a profile it is not matched to; resolved instead`,
    );
    return { linkTo: null };
  }

  /**
   * Apply global person link or creation after person insert. Returns the mint
   * reason when a fresh identity was minted, `null` when one was linked or
   * reused — the import report collects the unmatchable ones for the organizer.
   */
  private async applyGlobalPersonDecision(
    personId: string,
    row: CsvRow,
    linkTo: string | null,
    { clubId, profileClubId }: { clubId: string | null; profileClubId: string | null },
  ): Promise<IdentityMintReason | null> {
    if (!linkTo) return this.resolveProfile(personId, row, clubId);

    // Inherit the global profile's club when the CSV row didn't supply one (`clubsOfRow` read it
    // before the save). Keeps persons.club_id consistent with global_persons.club_id at link time
    // so views can drop the local/global COALESCE.
    const updates: { global_person_id: string; club_id?: string } = { global_person_id: linkTo };
    if (!clubId && profileClubId) updates.club_id = profileClubId;
    await this.linkProfile(personId, updates);
    return null;
  }

  /**
   * create_new: resolve to an existing global identity or mint a fresh one, via the shared
   * resolver (HEMA id and name, name+club+DOB, name+club, email and name). This is what stops a
   * roster imported per-event without email/DOB from minting a duplicate global_persons row per event.
   */
  private async resolveProfile(
    personId: string,
    row: CsvRow,
    clubId: string | null,
  ): Promise<IdentityMintReason | null> {
    const resolved = await this.globalPersonResolver.resolveOrCreateGlobalPerson({
      givenName: row.given_name,
      familyName: row.family_name,
      clubId,
      hemaRatingsId: row.hema_ratings_id ?? null,
      dateOfBirth: row.date_of_birth ?? null,
      email: row.email ?? null,
    });

    // Before the link, which may throw: a profile found later is no fresh one. Set weapons on a
    // freshly minted profile only. Linking to an existing profile leaves its curated weapons untouched.
    if (resolved.created && row.weapons) {
      try {
        await replaceFighterWeaponsFromCell(
          this.supabase.service as never,
          resolved.id,
          row.weapons,
        );
      } catch (weaponsError) {
        this.logger.warn(
          `import: weapons set failed for global person ${resolved.id}: ${
            weaponsError instanceof Error ? weaponsError.message : String(weaponsError)
          }`,
        );
      }
    }

    await this.linkProfile(personId, { global_person_id: resolved.id });
    return resolved.mintReason;
  }

  private mapPerson(p: Record<string, unknown>): Person {
    const club = p['clubs'] as { name: string } | null;
    return {
      id: p['id'] as string,
      eventId: p['event_id'] as string,
      givenName: p['given_name'] as string,
      familyName: p['family_name'] as string,
      email: (p['email'] as string | null) ?? null,
      clubId: (p['club_id'] as string | null) ?? null,
      clubLabel: club?.name ?? null,
      hemaRatingsId: (p['hema_ratings_id'] as string | null) ?? null,
      dateOfBirth: (p['date_of_birth'] as string | null) ?? null,
      genderCategory: (p['gender_category'] as GenderCategory | null) ?? null,
      notes: (p['notes'] as string | null) ?? null,
      claimStatus: (p['claim_status'] as 'unclaimed' | 'guest_active' | 'claimed') ?? 'unclaimed',
      claimedByUserId: (p['claimed_by_user_id'] as string | null) ?? null,
      globalPersonId: (p['global_person_id'] as string | null) ?? null,
      createdByUserId: (p['created_by_user_id'] as string | null) ?? null,
      createdAt: p['created_at'] as string,
      updatedAt: p['updated_at'] as string,
    };
  }
}
