/**
 * The notice of a bracket that could not fill itself (operator ruling 1176).
 *
 * The last Pool or Swiss bout of a Tournament fills its bracket by itself
 * (`MatchCompletionService.maybePopulateBracket`). When that fails, nothing retries it, and only a
 * click on "Auto-populate bracket" finishes it. So the Event's organisers are told.
 *
 * Who is told: the members of the Event's club who may press that button, admins and owners
 * (`populateBracket` asks `admin` of a person). The same audience as the safety-flag alert to a
 * club (`fightbook/spar-flag-notice.ts`). It goes like any notice: a push to a phone that is set
 * up, else an email. Like that alert, it passes the main switch (ruling 1177, `PASSES_MAIN_SWITCH`):
 * an organiser who turned every notice off still gets it, by email. It names the Tournament, never
 * an id. Its link opens the bracket page.
 *
 * Never throws: it runs in the catch of a bout's completion, which a scoring pad waits on. A failed
 * read or send is logged in our words.
 */
import type { Logger } from '@nestjs/common';
import { OwnWordsError, logReason, unreadable } from '../../common/log-reason';
import type { NotificationSchedulerService } from '../../workers/notification-scheduler.worker';
import { tellClubAdmins } from '../notifications/event-admins';
import { bracketNotFilled } from '../notifications/notice-texts/notice-texts';
import type { SupabaseService } from '../supabase/supabase.service';

export interface BracketNoticeDeps {
  supabase: SupabaseService;
  notifications: NotificationSchedulerService;
  logger: Pick<Logger, 'warn' | 'error'>;
  /** The site's domain, from the same `DOMAIN` setting as every mailed link. */
  domain: string;
}

/** The columns the notice reads: the name it says, and where its link goes. */
const BRACKET_NOTICE_TOURNAMENT_COLUMNS =
  'name, event_id, events!inner(organization_id, organizations!inner(slug))';

interface TournamentRow {
  name: string;
  event_id: string;
  events: { organization_id: string; organizations: { slug: string } | null } | null;
}

export async function tellBracketNotFilled(
  d: BracketNoticeDeps,
  tournamentId: string,
): Promise<void> {
  try {
    const tournament = await readTournament(d, tournamentId);
    const event = tournament.events;
    if (!event?.organizations) throw new OwnWordsError('the Tournament came without its club');
    const url = `https://admin.${d.domain}/org/${event.organizations.slug}/events/${tournament.event_id}/bracket?tournamentId=${tournamentId}`;
    const what = `The bracket notice of Tournament ${tournamentId}`;
    await tellClubAdmins(d, event.organization_id, what, {
      kind: 'bracket_not_filled',
      entityId: tournamentId,
      ...bracketNotFilled(tournament.name),
      url,
    });
  } catch (cause) {
    d.logger.error(
      `The bracket notice of Tournament ${tournamentId} was not sent: ${logReason(cause)}`,
    );
  }
}

async function readTournament(d: BracketNoticeDeps, tournamentId: string): Promise<TournamentRow> {
  const { data, error } = await d.supabase.service
    .from('tournaments')
    .select(BRACKET_NOTICE_TOURNAMENT_COLUMNS)
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw unreadable('the read of tournaments', error);
  if (!data) throw new OwnWordsError('the Tournament is gone');
  return data as unknown as TournamentRow;
}
