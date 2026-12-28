import { Injectable, Logger } from '@nestjs/common';
import { databaseFailed } from '../../common/database-failed';
import { SupabaseService } from '../supabase/supabase.service';

type CountQuery = PromiseLike<{ count: number | null; error: { code?: string } | null }> & {
  eq(column: string, value: unknown): CountQuery;
  neq(column: string, value: unknown): CountQuery;
  gte(column: string, value: string): CountQuery;
  in(column: string, values: unknown[]): CountQuery;
  is(column: string, value: unknown): CountQuery;
};

/** Null: the number was not read. The dashboard shows a dash, never "0". */
type Total = number | null;

export interface AdminDashboardStats {
  generatedAt: string;
  organizations: {
    total: Total;
    active: Total;
    suspended: Total;
  };
  events: {
    total: Total;
    draft: Total;
    publishedOrRunning: Total;
    completed: Total;
  };
  tournaments: {
    total: Total;
    draft: Total;
    active: Total;
    completed: Total;
  };
  people: {
    globalPersons: Total;
    fighters: Total;
    eventPersons: Total;
    claimedProfiles: Total;
  };
  activity: {
    registrations: Total;
    matches: Total;
    completedMatches: Total;
    exchanges: Total;
  };
  recent: {
    days: number;
    newOrganizations: Total;
    newEvents: Total;
    newTournaments: Total;
    newGlobalPersons: Total;
    completedMatches: Total;
  };
  clubs: {
    total: Total;
  };
  leagues: {
    total: Total;
  };
  platformUsers: {
    total: Total;
  };
}

@Injectable()
export class AdminDashboardStatsService {
  private readonly logger = new Logger(AdminDashboardStatsService.name);

  constructor(private readonly supabase: SupabaseService) {}

  async getStats(): Promise<AdminDashboardStats> {
    const recentDays = 30;
    const since = new Date(Date.now() - recentDays * 24 * 60 * 60 * 1000).toISOString();

    // Test events are excluded from platform stats. CLUB EVENTS ARE NOT — a club
    // night is real activity on the platform, unlike a dry run. This is
    // deliberately different from the career/league gate (countsTowardStats in
    // @myclash/types, which counts only 'standard'); do NOT unify the two.
    // matches/exchanges/tournaments reach events.event_kind via inner-join embeds
    // (a filter on the embedded column restricts the count).
    const platformTournament = 'id, events!inner(event_kind)';
    const platformPerson = platformTournament;
    const platformRegistration = 'id, tournaments!inner(events!inner(event_kind))';
    const platformMatch = 'id, phases!inner(tournaments!inner(events!inner(event_kind)))';
    const platformExchange =
      'id, matches!inner(phases!inner(tournaments!inner(events!inner(event_kind))))';

    const [
      organizationsTotal,
      organizationsActive,
      organizationsSuspended,
      eventsTotal,
      eventsDraft,
      eventsPublishedOrRunning,
      eventsCompleted,
      tournamentsTotal,
      tournamentsDraft,
      tournamentsCompleted,
      globalPersons,
      fighters,
      eventPersons,
      claimedProfiles,
      registrations,
      matches,
      completedMatches,
      exchanges,
      newOrganizations,
      newEvents,
      newTournaments,
      newGlobalPersons,
      recentCompletedMatches,
      clubsTotal,
      leaguesTotal,
      platformUsersTotal,
    ] = await Promise.all([
      this.countRows('organizations'),
      this.countRows('organizations', (query) => query.eq('status', 'active')),
      this.countRows('organizations', (query) => query.eq('status', 'suspended')),
      this.countRows('events', (query) => query.neq('event_kind', 'test')),
      this.countRows('events', (query) => query.eq('status', 'draft').neq('event_kind', 'test')),
      this.countRows('events', (query) =>
        query.in('status', ['published', 'running']).neq('event_kind', 'test'),
      ),
      this.countRows('events', (query) =>
        query.eq('status', 'completed').neq('event_kind', 'test'),
      ),
      this.countRows(
        'tournaments',
        (query) => query.neq('events.event_kind', 'test'),
        platformTournament,
      ),
      this.countRows(
        'tournaments',
        (query) => query.eq('status', 'draft').neq('events.event_kind', 'test'),
        platformTournament,
      ),
      this.countRows(
        'tournaments',
        (query) => query.eq('status', 'completed').neq('events.event_kind', 'test'),
        platformTournament,
      ),
      this.countRows('global_persons'),
      this.countRows('global_persons', (query) => query.eq('is_fighter', true)),
      this.countRows('persons', (query) => query.neq('events.event_kind', 'test'), platformPerson),
      this.countRows(
        'persons',
        (query) => query.eq('claim_status', 'claimed').neq('events.event_kind', 'test'),
        platformPerson,
      ),
      this.countRows(
        'registrations',
        (query) => query.neq('tournaments.events.event_kind', 'test'),
        platformRegistration,
      ),
      this.countRows(
        'matches',
        (query) => query.neq('phases.tournaments.events.event_kind', 'test'),
        platformMatch,
      ),
      this.countRows(
        'matches',
        (query) =>
          query.eq('status', 'completed').neq('phases.tournaments.events.event_kind', 'test'),
        platformMatch,
      ),
      this.countRows(
        'exchanges',
        (query) => query.neq('matches.phases.tournaments.events.event_kind', 'test'),
        platformExchange,
      ),
      this.countRows('organizations', (query) => query.gte('created_at', since)),
      this.countRows('events', (query) => query.gte('created_at', since).neq('event_kind', 'test')),
      this.countRows(
        'tournaments',
        (query) => query.gte('created_at', since).neq('events.event_kind', 'test'),
        platformTournament,
      ),
      this.countRows('global_persons', (query) => query.gte('created_at', since)),
      this.countRows(
        'matches',
        (query) =>
          query
            .eq('status', 'completed')
            .gte('ended_at', since)
            .neq('phases.tournaments.events.event_kind', 'test'),
        platformMatch,
      ),
      this.countRows('clubs', (query) => query.is('archived_at', null)),
      this.countRows('leagues'),
      this.countAccounts(),
    ]);

    return {
      generatedAt: new Date().toISOString(),
      organizations: {
        total: organizationsTotal,
        active: organizationsActive,
        suspended: organizationsSuspended,
      },
      events: {
        total: eventsTotal,
        draft: eventsDraft,
        publishedOrRunning: eventsPublishedOrRunning,
        completed: eventsCompleted,
      },
      tournaments: {
        total: tournamentsTotal,
        draft: tournamentsDraft,
        active:
          tournamentsTotal === null || tournamentsDraft === null || tournamentsCompleted === null
            ? null
            : Math.max(tournamentsTotal - tournamentsDraft - tournamentsCompleted, 0),
        completed: tournamentsCompleted,
      },
      people: {
        globalPersons,
        fighters,
        eventPersons,
        claimedProfiles,
      },
      activity: {
        registrations,
        matches,
        completedMatches,
        exchanges,
      },
      recent: {
        days: recentDays,
        newOrganizations,
        newEvents,
        newTournaments,
        newGlobalPersons,
        completedMatches: recentCompletedMatches,
      },
      clubs: { total: clubsTotal },
      leagues: { total: leaguesTotal },
      platformUsers: { total: platformUsersTotal },
    };
  }

  /** Null when the sign-in service gave no number: the card shows a dash, never "0 accounts". */
  private async countAccounts(): Promise<Total> {
    const total = await this.supabase.countAuthAdminUsers();
    if (total === null)
      this.logger.warn('The number of accounts was not read from the sign-in service');
    return total;
  }

  private async countRows(
    table: string,
    apply?: (query: CountQuery) => CountQuery,
    selectExpr = '*',
  ): Promise<Total> {
    try {
      let query = this.supabase.service
        .from(table)
        .select(selectExpr, { count: 'exact', head: true }) as unknown as CountQuery;
      if (apply) query = apply(query);

      const { count, error } = await query;
      if (error) throw databaseFailed(`the count of ${table}`, error);
      return count;
    } catch {
      return null;
    }
  }
}
