/**
 * One notice about a Tournament to the people who run its Event: the club's admins and owners, by push,
 * else by email. It names the Tournament, never an id, and its link opens one page of the organiser app.
 *
 * Never throws: it follows a result, which a scoring pad may wait on. A failed read or send is logged
 * in our words.
 */
import type { Logger } from '@nestjs/common';
import { OwnWordsError, logReason, unreadable } from '../../common/log-reason';
import type {
  NotificationKind,
  NotificationSchedulerService,
} from '../../workers/notification-scheduler.worker';
import type { SupabaseService } from '../supabase/supabase.service';
import { tellClubAdmins } from './event-admins';
import type { NoticeEmailText } from './notice-texts/notice-texts';

export interface TournamentNoticeDeps {
  supabase: SupabaseService;
  notifications: Pick<NotificationSchedulerService, 'sendImmediate'>;
  logger: Pick<Logger, 'warn' | 'error'>;
  /** The site's domain, from the same `DOMAIN` setting as every mailed link. */
  domain: string;
}

export interface TournamentNotice {
  kind: NotificationKind;
  /** The log's name of the notice: "The bracket notice". */
  name: string;
  /** What makes it another notice, past the one of the day (`ScheduledNotificationJob`); the Tournament alone if absent. */
  subject?: string;
  /** The page of the Event its link opens, on this Tournament. */
  page: 'bracket' | 'finalranking';
  text: (tournament: string) => NoticeEmailText;
}

/** The columns the notice reads: the name it says, and where its link goes. */
const TOURNAMENT_NOTICE_COLUMNS =
  'name, event_id, events!inner(organization_id, organizations!inner(slug))';

interface TournamentRow {
  name: string;
  event_id: string;
  events: { organization_id: string; organizations: { slug: string } | null } | null;
}

export async function tellTournamentAdmins(
  d: TournamentNoticeDeps,
  tournamentId: string,
  { kind, name, page, subject, text }: TournamentNotice,
): Promise<void> {
  const what = `${name} of Tournament ${tournamentId}`;
  try {
    const tournament = await readTournament(d, tournamentId);
    const event = tournament.events;
    if (!event?.organizations) throw new OwnWordsError('the Tournament came without its club');
    const url = `https://admin.${d.domain}/org/${event.organizations.slug}/events/${tournament.event_id}/${page}?tournamentId=${tournamentId}`;
    await tellClubAdmins(d, event.organization_id, what, {
      kind,
      entityId: tournamentId,
      ...(subject ? { subject } : {}),
      ...text(tournament.name),
      url,
    });
  } catch (cause) {
    d.logger.error(`${what} was not sent: ${logReason(cause)}`);
  }
}

async function readTournament(
  d: TournamentNoticeDeps,
  tournamentId: string,
): Promise<TournamentRow> {
  const { data, error } = await d.supabase.service
    .from('tournaments')
    .select(TOURNAMENT_NOTICE_COLUMNS)
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw unreadable('the read of tournaments', error);
  if (!data) throw new OwnWordsError('the Tournament is gone');
  return data as unknown as TournamentRow;
}
