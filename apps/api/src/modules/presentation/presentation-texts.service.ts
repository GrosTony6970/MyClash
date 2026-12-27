import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { PresentationTextRow } from '@myclash/types/presentation';
import { formatOrDamaged } from '@myclash/types/tournament-format';
import { insertAuditLog } from '../../common/audit-log';
import { databaseFailed } from '../../common/database-failed';
import { databaseReason } from '../../common/log-reason';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { SupabaseService } from '../supabase/supabase.service';
import { openProfileIds, type TextHolder, textSourceOf } from './presentation-text-source';

/** What the organiser presses: a text for this Event, "Hide", or "Use the profile's text". */
export type PresentationTextChoice =
  { source: 'event'; text: string } | { source: 'hidden' } | { source: 'profile' };

type TournamentRow = {
  id: string;
  name: string;
  presentation_from: string;
  entrant_kind: string;
  format_json: unknown;
};

type EntryRow = {
  id: string;
  tournament_id: string;
  person_id: string;
  persons: TextHolder & {
    given_name: string;
    family_name: string;
    clubs: { name: string } | null;
  };
};

/** The database sorts text under ICU `fr-FR`, and so does the roster this list stands beside. */
const NAME_ORDER = new Intl.Collator('fr-FR');

/**
 * Has it a bout that the table can present one day? Its setting offers some, and its format ends
 * with a bracket. A team has no text (ruling 1827). A format that cannot be read is taken: it may
 * hold a bracket, and a text nobody could check would then come on the screen.
 */
function presentsFighters({ presentation_from, entrant_kind, format_json }: TournamentRow) {
  if (presentation_from === 'off' || entrant_kind === 'team') return false;
  const format = formatOrDamaged(format_json);
  return format === 'damaged' || format.ending !== 'none';
}

const rowOf = (
  { person_id, persons }: EntryRow,
  tournamentNames: string[],
  open: ReadonlySet<string>,
) => ({
  personId: person_id,
  name: `${persons.given_name} ${persons.family_name}`.trim(),
  clubName: persons.clubs?.name ?? null,
  tournamentNames,
  ...textSourceOf(persons, open),
});

/**
 * The short texts of an Event's Fighters on the big screen, as its organiser sees and changes them
 * (ruling 1825). What the organiser writes is on the Event's Person: the Fighter's profile is read
 * here, and never written.
 */
@Injectable()
export class PresentationTextsService {
  private readonly logger = new Logger(PresentationTextsService.name);

  constructor(private readonly supabase: SupabaseService) {}

  /** Who is entered in a Tournament that presents Fighters, once each, by family name. */
  async list(eventId: string): Promise<PresentationTextRow[]> {
    const names = await this.tournamentNames(eventId);
    if (names.size === 0) return [];
    const entries = await readEveryRowOfListOrFault<EntryRow>(
      'the read of registrations',
      [...names.keys()],
      (ids) =>
        this.supabase.service
          .from('registrations')
          .select(
            'id, tournament_id, person_id, persons!inner(given_name, family_name, presentation_text, presentation_text_hidden, clubs(name), global_persons(id, presentation_text, deleted_at, merged_into_id, account_deleted_at))',
          )
          .in('tournament_id', ids)
          .in('status', ['registered', 'checked_in']),
    );
    // Asked of the profiles that have a text: the others have nothing to hide.
    const open = await openProfileIds(
      this.supabase,
      entries
        .map(({ persons }) => persons.global_persons)
        .filter((profile) => profile?.presentation_text),
    );
    const byPerson = new Map<string, EntryRow[]>();
    for (const entry of entries) {
      byPerson.set(entry.person_id, [...(byPerson.get(entry.person_id) ?? []), entry]);
    }
    return [...byPerson.values()]
      .sort(([a], [b]) => byName(a!.persons, b!.persons))
      .map((of) =>
        rowOf(
          of[0]!,
          of.map((entry) => names.get(entry.tournament_id)!).sort(NAME_ORDER.compare),
          open,
        ),
      );
  }

  /**
   * One press. "Hide" keeps the Event's text under it. THE RACE, accepted: two organisers on one
   * Fighter, and the last press stays, whole. The Fighter who saves the profile at the same moment
   * writes another row.
   */
  async choose(personId: string, choice: PresentationTextChoice, actorUserId: string) {
    const { data, error } = await this.supabase.service
      .from('persons')
      .update({ ...columnsOf(choice), updated_at: new Date().toISOString() })
      .eq('id', personId)
      .select('id')
      .maybeSingle();
    if (error) throw databaseFailed('the write of persons', error);
    if (!data) throw new NotFoundException(`Person ${personId} not found`);
    // The source alone: the audit log outlives an erasure, and needs no text to say who chose.
    const audit = await insertAuditLog(this.supabase.service, {
      actorUserId,
      action: 'person.presentation_text',
      entityType: 'person',
      entityId: personId,
      payload: { source: choice.source },
    });
    if (audit.error) {
      this.logger.warn(
        `No audit line for person.presentation_text: ${databaseReason(audit.error)}`,
      );
    }
  }

  /** By id, the names of the Event's Tournaments that present Fighters. */
  private async tournamentNames(eventId: string): Promise<Map<string, string>> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id, name, presentation_from, entrant_kind, format_json')
      .eq('event_id', eventId);
    if (error) throw databaseFailed('the read of tournaments', error);
    const rows = (data ?? []) as TournamentRow[];
    return new Map(rows.filter(presentsFighters).map(({ id, name }) => [id, name]));
  }
}

const byName = (a: EntryRow['persons'], b: EntryRow['persons']) =>
  NAME_ORDER.compare(a.family_name, b.family_name) ||
  NAME_ORDER.compare(a.given_name, b.given_name);

function columnsOf(choice: PresentationTextChoice) {
  if (choice.source === 'hidden') return { presentation_text_hidden: true };
  return {
    presentation_text: choice.source === 'event' ? choice.text : null,
    presentation_text_hidden: false,
  };
}
