import { Injectable, NotFoundException } from '@nestjs/common';
import type { HeadToHead } from '@myclash/types/head-to-head';
import { isPublicTournamentEmbed } from '../../common/auth/competition-visibility';
import { publiclyKnownProfileIds } from '../../common/auth/hidden-entrants';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { SupabaseService } from '../supabase/supabase.service';
import { REACHABLE_COLUMNS, type ReachableRow, isReachable } from './directory-predicate';
import { type BoutBetween, headToHeadOf } from './head-to-head';

/** The Global Person of each side of a bout; null on a team side and on an empty one. */
const SIDES_SELECT =
  'updated_at, red:registrations!matches_red_registration_id_fkey(persons(global_person_id)), blue:registrations!matches_blue_registration_id_fkey(persons(global_person_id))';

const PROFILE_SELECT = `id, display_name, ${REACHABLE_COLUMNS.join(', ')}`;

const ENTRY_SELECT =
  'id, tournament_id, persons!inner(global_person_id), tournaments(name, weapon, status, events(name, slug, start_date, status, event_kind))';

const BOUT_SELECT =
  'id, red_registration_id, blue_registration_id, winner_registration_id, red_score, blue_score, end_reason, started_at, scheduled_at, created_at';

type SideEmbed = { persons: { global_person_id: string | null } | null } | null;

type ProfileRow = ReachableRow & { id: string; display_name: string };

/** An entry of one of the two, with its Tournament. */
interface EntryRow extends Record<string, unknown> {
  id: string;
  tournament_id: string;
  persons: { global_person_id: string };
  tournaments: BoutBetween['tournament'];
}

type BoutRow = BoutBetween['bout'] & Record<string, unknown>;

const NOTHING: HeadToHead = { shown: false };

/**
 * The bouts between two Fighters across every public Event (rulings 1740, 1741): the reads. What a
 * line says and what counts is `headToHeadOf`'s.
 */
@Injectable()
export class HeadToHeadService {
  // Value import, not `import type`: Nest needs the runtime class for DI metadata.
  constructor(private readonly supabase: SupabaseService) {}

  /**
   * The answers being read now, by bout and by its last change (0181 moves `updated_at` at every
   * write). Every page open on a bout asks in the instant it ends, and one answer is ten to forty
   * reads beside the live scoring: they share one. A read begun before the bout ended has an older
   * key, so it never answers a page that asks after it.
   */
  private readonly underWay = new Map<string, Promise<HeadToHead>>();

  /** The two Fighters of a bout, red as "A". Who may read the bout is the door's question. */
  async ofBout(matchId: string): Promise<HeadToHead> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(SIDES_SELECT)
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    if (!data) throw new NotFoundException('Match not found');
    const bout = data as unknown as { updated_at: string; red: SideEmbed; blue: SideEmbed };
    const key = `${matchId} ${bout.updated_at}`;
    const running = this.underWay.get(key);
    if (running) return running;
    const answer = this.between(
      bout.red?.persons?.global_person_id,
      bout.blue?.persons?.global_person_id,
    ).finally(() => this.underWay.delete(key));
    this.underWay.set(key, answer);
    return answer;
  }

  /**
   * Two Fighters by the address of their public page, the first as "A". An unknown address answers as
   * a hidden profile does: nothing to show, or the difference would say that she exists (ruling 174).
   */
  async ofFighters(slugA: string, slugB: string): Promise<HeadToHead> {
    const [a, b] = await Promise.all([this.idOfSlug(slugA), this.idOfSlug(slugB)]);
    return this.between(a, b);
  }

  /** One read an address, not one `.in()` of two: the address is typed by anybody, and a quote in it
   *  would break the list. */
  private async idOfSlug(slug: string): Promise<string | undefined> {
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('id')
      .eq('slug', slug)
      .maybeSingle();
    if (error) throw databaseFailed('the read of global_persons', error);
    return (data as { id: string } | null)?.id;
  }

  /**
   * The bouts between two profiles. Nothing when one is missing, when both are the same, or when one
   * has no public page: a hidden Fighter's bouts must not be rebuilt through her opponent (174).
   */
  private async between(
    a: string | null | undefined,
    b: string | null | undefined,
  ): Promise<HeadToHead> {
    if (!a || !b || a === b) return NOTHING;
    // Side by side: the page of a live bout waits for this answer.
    const [names, bouts] = await Promise.all([this.publicNames([a, b]), this.boutsBetween(a, b)]);
    const [nameA, nameB] = [names.get(a), names.get(b)];
    if (nameA === undefined || nameB === undefined) return NOTHING;
    return { shown: true, nameA, nameB, ...headToHeadOf(bouts) };
  }

  /** The name of each of these profiles that has a public page: live, and known to the public. */
  private async publicNames(ids: string[]): Promise<Map<string, string>> {
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select(PROFILE_SELECT)
      .in('id', ids);
    if (error) throw databaseFailed('the read of global_persons', error);
    const live = ((data ?? []) as unknown as ProfileRow[]).filter(isReachable);
    const known = await publiclyKnownProfileIds(
      { supabase: this.supabase },
      live.map((row) => row.id),
    );
    return new Map(live.filter(({ id }) => known.has(id)).map((row) => [row.id, row.display_name]));
  }

  private async boutsBetween(a: string, b: string): Promise<BoutBetween[]> {
    const db = this.supabase.service;
    const entries = await readEveryRowOfListOrFault<EntryRow>(
      'the read of registrations',
      [a, b],
      (piece) =>
        db.from('registrations').select(ENTRY_SELECT).in('persons.global_person_id', piece),
    );
    const open = entries.filter((entry) => isPublicTournamentEmbed(entry.tournaments));
    const ofB = open.filter((entry) => entry.persons.global_person_id === b);
    // They can only have met in a Tournament that holds an entry of each.
    const shared = new Set(ofB.map((entry) => entry.tournament_id));
    const ofA = new Map(
      open
        .filter((entry) => entry.persons.global_person_id === a && shared.has(entry.tournament_id))
        .map((entry) => [entry.id, entry]),
    );
    const idsOfB = new Set(ofB.map((entry) => entry.id));
    const bouts = await readEveryRowOfListOrFault<BoutRow>(
      'the read of matches',
      [...ofA.keys()],
      (piece) =>
        db
          .from('matches')
          .select(BOUT_SELECT)
          .eq('status', 'completed')
          .or(
            `red_registration_id.in.(${piece.join(',')}),blue_registration_id.in.(${piece.join(',')})`,
          ),
    );
    return bouts.flatMap((bout): BoutBetween[] => {
      const { red_registration_id: red, blue_registration_id: blue } = bout;
      const redOfA = ofA.get(red ?? '');
      const blueOfA = ofA.get(blue ?? '');
      if (redOfA && idsOfB.has(blue ?? '')) {
        return [{ sideOfA: 'red', bout, tournament: redOfA.tournaments }];
      }
      if (blueOfA && idsOfB.has(red ?? '')) {
        return [{ sideOfA: 'blue', bout, tournament: blueOfA.tournaments }];
      }
      return [];
    });
  }
}
