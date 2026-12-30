/**
 * The notice of a winner decision, and of its take-back (rulings 2056 and 2058): the table gave a
 * Match to one side by hand, or undid that with Re-open or Reset. The Event's organisers are told: the
 * club's admins and owners, by push, else by email, with a link to the bout's page.
 *
 * It passes the main switch, as the bracket notice does (`PASSES_MAIN_SWITCH`). Each notice is about
 * the RECORD, never the bout: "Anna", cancelled, then "Ben" are two records, so every message goes.
 * The reason is not in it: the words can show on a locked phone. The page and the Live board say it.
 *
 * Never throws and is not waited for: it follows a press of the scoring pad.
 */
import { OwnWordsError, logReason, unreadable } from '../../common/log-reason';
import { readDecision } from '../matches/decision-record';
import { tellClubAdmins } from '../notifications/event-admins';
import { decisionCancelled, winnerDecided } from '../notifications/notice-texts/decision-texts';
import type { TournamentNoticeDeps } from '../notifications/tournament-notice';

export type DecisionNews = 'decided' | 'cancelled';

interface EventOfRecord {
  tournaments: {
    event_id: string;
    events: { organization_id: string; organizations: { slug: string } | null } | null;
  } | null;
}

export async function tellWinnerDecision(
  d: TournamentNoticeDeps,
  recordId: string,
  news: DecisionNews,
): Promise<void> {
  const what = `The notice of winner decision ${recordId} (${news})`;
  try {
    const [decision, event] = await Promise.all([
      readDecision(d.supabase.service, recordId),
      eventOf(d, recordId),
    ]);
    if (!decision) throw new OwnWordsError('the decision is gone');
    const words = news === 'decided' ? winnerDecided : decisionCancelled;
    await tellClubAdmins(d, event.clubId, what, {
      kind: 'winner_decision',
      entityId: recordId,
      // One job per id: the take-back is another notice than the decision.
      subject: news === 'decided' ? recordId : `cancelled-${recordId}`,
      ...words({
        bout: decision.label,
        winner: decision.winnerName ?? '?',
        loser: decision.loserName ?? '?',
      }),
      url: `https://admin.${d.domain}/org/${event.slug}/events/${event.id}/matches/${decision.matchId}`,
    });
  } catch (cause) {
    d.logger.error(`${what} was not sent: ${logReason(cause)}`);
  }
}

/** The club that is told, and where the link goes. */
async function eventOf(d: TournamentNoticeDeps, recordId: string) {
  const { data, error } = await d.supabase.service
    .from('match_forfeits')
    .select('tournaments!inner(event_id, events!inner(organization_id, organizations!inner(slug)))')
    .eq('id', recordId)
    .maybeSingle();
  if (error) throw unreadable('the read of match_forfeits', error);
  const tournament = (data as unknown as EventOfRecord | null)?.tournaments;
  const event = tournament?.events;
  if (!event?.organizations) throw new OwnWordsError('the decision came without its club');
  return {
    id: tournament!.event_id,
    clubId: event.organization_id,
    slug: event.organizations.slug,
  };
}
