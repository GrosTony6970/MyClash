import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import type { CsvImportEntries, ImportRowReason } from '@myclash/types';
import { databaseFailed } from '../../common/database-failed';
import { completedEventRefusal } from '../../common/event-readonly/event-readonly.guard';
import { logReason } from '../../common/log-reason';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { storedKind } from '../events/tournament-kind';
import { RegistrationsService } from '../registrations/registrations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { headerKey } from './csv-columns';

/** Somebody of the file who is on the Event's roster now, new or not, with the row's Tournaments. */
export interface ImportedPerson {
  line: number;
  name: string;
  personId: string;
  tournaments?: string;
}

interface ListedTournament {
  id: string;
  name: string;
  slug: string;
  team: boolean;
}

/** "Longsword | Rapier": the names of a cell, as the `weapons` cell separates its own. */
export const namesOfCell = (cell: string | undefined): string[] =>
  (cell ?? '')
    .split('|')
    .map((name) => name.trim())
    .filter(Boolean);

/** An entry that puts nobody on a piste, as the counts read it (`entrantCountsOf`). */
const NOT_ACTIVE = new Set(['withdrawn', 'disqualified', 'waitlist']);

/** A Tournament by its name or its address, without case or accents, as a header is matched. */
const named = (tournaments: readonly ListedTournament[], name: string) => {
  const key = headerKey(name);
  return tournaments.find((t) => headerKey(t.name) === key || headerKey(t.slug) === key);
};

/**
 * The people of a roster import entered in Tournaments (UX U21): by the file's own column when it has
 * one, else all of them in the one the organiser chose. Each goes through the door of the
 * Participants page (`RegistrationsService.create`), one by one: its seats, its bib, its profile.
 *
 * Somebody already on the roster is entered too: the list of the Sabre holds people the list of the
 * Longsword brought in before. One already in the Tournament is left as they are, and is no problem;
 * one who withdrew from it, or waits for a seat, is said, for the file asks for something else.
 */
@Injectable()
export class ImportEntriesService {
  private readonly logger = new Logger(ImportEntriesService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly registrations: RegistrationsService,
  ) {}

  /** The names of these cells that no individual Tournament of the Event has, each once. */
  async unknownNames(eventId: string, cells: ReadonlyArray<string | undefined>): Promise<string[]> {
    const names = [...new Set(cells.flatMap(namesOfCell))];
    if (names.length === 0) return [];
    const tournaments = await this.tournamentsOf(eventId);
    return names.filter((name) => named(tournaments, name)?.team !== false);
  }

  /** Refuses the choice of the whole file before a row is written. */
  async assertMayEnter(eventId: string, tournamentId: string): Promise<void> {
    const chosen = (await this.tournamentsOf(eventId)).find((t) => t.id === tournamentId);
    if (!chosen || chosen.team) {
      throw new BadRequestException('Choose an individual tournament of this event');
    }
    if (await this.isOver(eventId)) throw completedEventRefusal();
  }

  async enter(
    eventId: string,
    people: readonly ImportedPerson[],
    tournamentId: string | null,
  ): Promise<CsvImportEntries> {
    const tournaments = await this.tournamentsOf(eventId);
    const chosen = tournaments.find((t) => t.id === tournamentId);
    const already = await this.entriesOf(tournaments.filter((t) => !t.team).map((t) => t.id));
    // Nobody is entered after the end (ruling 1051): the rows say so, the people are saved.
    const over = await this.isOver(eventId);
    const counts = new Map(tournaments.map((t) => [t.id, 0]));
    const report: CsvImportEntries = { entered: [], notEntered: [] };
    for (const person of people) {
      for (const name of chosen ? [chosen.name] : namesOfCell(person.tournaments)) {
        const tournament = chosen ?? named(tournaments, name);
        const key = `${tournament?.id} ${person.personId}`;
        const status = already.get(key);
        if (status && !NOT_ACTIVE.has(status)) continue;
        const problem = status
          ? 'entry_not_active'
          : over
            ? 'not_entered'
            : await this.enterOne(person, tournament);
        if (problem) {
          report.notEntered.push({
            line: person.line,
            name: person.name,
            reason: problem,
            value: name,
          });
          continue;
        }
        already.set(key, 'registered');
        counts.set(tournament!.id, counts.get(tournament!.id)! + 1);
      }
    }
    report.entered = tournaments.flatMap(({ id, name }) => {
      const count = counts.get(id) ?? 0;
      return count > 0 ? [{ tournamentId: id, tournament: name, count }] : [];
    });
    return report;
  }

  /** Null when entered. One that fails never stops the rest, as a row of the import. */
  private async enterOne(
    person: ImportedPerson,
    tournament: ListedTournament | undefined,
  ): Promise<ImportRowReason | null> {
    if (!tournament) return 'tournament_unknown';
    if (tournament.team) return 'tournament_is_team';
    try {
      await this.registrations.create(tournament.id, { personId: person.personId });
      return null;
    } catch (cause) {
      const reason =
        cause instanceof ConflictException
          ? (cause.getResponse() as { reason?: string }).reason
          : undefined;
      if (reason === 'tournament_full') return 'tournament_full';
      // By its place, never its name.
      this.logger.warn(`import: row on line ${person.line} not entered: ${logReason(cause)}`);
      return 'not_entered';
    }
  }

  private async tournamentsOf(eventId: string): Promise<ListedTournament[]> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id, name, slug, entrant_kind')
      .eq('event_id', eventId)
      .order('sort_order', { ascending: true });
    if (error) throw databaseFailed('the read of tournaments', error);
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row['id']),
      name: String(row['name']),
      slug: String(row['slug']),
      team: storedKind(row['entrant_kind']) === 'team',
    }));
  }

  /** Who is in which of these Tournaments already, and how: one entry a person. */
  private async entriesOf(tournamentIds: readonly string[]): Promise<Map<string, string>> {
    const rows = await readEveryRowOfListOrFault<{
      id: string;
      tournament_id: string;
      person_id: string;
      status: string | null;
    }>('the read of registrations', tournamentIds, (ids) =>
      this.supabase.service
        .from('registrations')
        .select('id, tournament_id, person_id, status')
        .in('tournament_id', ids),
    );
    return new Map(
      rows.map((row) => [`${row.tournament_id} ${row.person_id}`, row.status ?? 'registered']),
    );
  }

  private async isOver(eventId: string): Promise<boolean> {
    const { data, error } = await this.supabase.service
      .from('events')
      .select('status')
      .eq('id', eventId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of events', error);
    return (data as { status?: string } | null)?.status === 'completed';
  }
}
