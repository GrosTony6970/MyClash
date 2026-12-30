/**
 * alert-visibility.ts — may a "starting soon" still fire?
 *
 * An alert is queued when its bout, duty or Workshop gets a time, and an organiser times a draft
 * before publishing it (the planner, ruling 166b). Publishing queues nothing again, so the check
 * runs when the alert FIRES: one about a draft is dropped then, for everyone, a club member
 * included: a follower's alerts (rulings 129, 130, 163) and the fighter's and the referee's own
 * (rulings 183, 184); a duty holds ruling 126's bar. A TEST Event rings like any other: it is a
 * rehearsal of the day (ruling 185). A draft published before the minute comes still rings; one
 * sent back to draft goes silent. A deleted one is silent too, and so is a cancelled Workshop
 * session. The referee's lock message is sent
 * at once, so a draft going to published or running sends it again (rulings 186, 190, 191).
 */
import {
  isPublicTournamentEmbed,
  PUBLIC_TOURNAMENT_STATUSES,
} from '../common/auth/competition-visibility';
import { isPublicEvent } from '../common/auth/event-read-gate';
import {
  isWorkshopNews,
  PUBLIC_WORKSHOP_STATUSES,
  WORKSHOP_NEWS_EMBED,
} from '../modules/workshops/workshop-visibility';
import type { SupabaseService } from '../modules/supabase/supabase.service';
import type { NotificationKind, ScheduledNotificationJob } from './notification-scheduler.worker';

type Row = Record<string, unknown> | null;
/** Is the thing this alert is about public right now? */
type Check = (supabase: SupabaseService, id: string) => Promise<boolean>;

const TOURNAMENT = 'tournaments(status, events(status))';

/** A to-one embed, as PostgREST hands it: an object or a one-element array. */
export const one = (value: unknown): Row =>
  (Array.isArray(value) ? (value[0] ?? null) : (value ?? null)) as Row;

/** The Tournament embed of a bout or a Pool: `phases(tournaments(…))`. */
const tournamentOf = (holder: Row): Row => one(one(holder?.['phases'])?.['tournaments']);

/**
 * An Event that is not a draft, whatever its kind (ruling 185): `isPublicEvent` asked of the
 * status alone. A row read without its status is silent.
 */
const eventRings = (event: Row): boolean =>
  Boolean(event?.['status']) && isPublicEvent({ status: event?.['status'] });

/** A published, running or completed Tournament of an Event that rings, a TEST Event included. */
export const tournamentRings = (tournament: Row): boolean =>
  PUBLIC_TOURNAMENT_STATUSES.has(String(tournament?.['status'])) &&
  eventRings(one(tournament?.['events']));

/** The row the alert is about, or null when it is gone. A failed read fails the job: no send. */
async function readRow(
  supabase: SupabaseService,
  [table, select, what]: readonly [string, string, string],
  id: string,
): Promise<Row> {
  const { data, error } = await supabase.service
    .from(table)
    .select(select)
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`${what} read failed: ${error.message}`);
  return data as Row;
}

const boutIsPublic: Check = async (supabase, id) => {
  const read = ['matches', `phases(${TOURNAMENT})`, 'alert bout'] as const;
  return tournamentRings(tournamentOf(await readRow(supabase, read, id)));
};

/**
 * Whether a referee duty is public, so that its referee is told of it: a Pool's or a bout's in a public
 * Tournament, a piste's in a public Event. The row as `dutyIsPublic` reads it, or with more columns.
 */
export const dutyRings = (duty: Row): boolean => {
  const tournament = tournamentOf(one(duty?.['pools'])) ?? tournamentOf(one(duty?.['matches']));
  return tournament ? tournamentRings(tournament) : eventRings(one(duty?.['events']));
};

const dutyIsPublic: Check = async (supabase, id) => {
  const select = `events(status), pools(phases(${TOURNAMENT})), matches(phases(${TOURNAMENT}))`;
  return dutyRings(
    await readRow(supabase, ['referee_assignments', select, 'alert referee duty'], id),
  );
};

/**
 * A moved duty's message (ruling 1073): news only in a public Tournament of a public Event that is not a
 * TEST Event, as a moved Workshop's. Its reminder rings in a TEST Event all the same (ruling 185).
 */
const dutyMoveIsNews: Check = async (supabase, id) => {
  const news = 'phases(tournaments(status, events(status, event_kind)))';
  const read = ['referee_assignments', `pools(${news}), matches(${news})`, 'moved duty'] as const;
  const duty = await readRow(supabase, read, id);
  return isPublicTournamentEmbed(
    tournamentOf(one(duty?.['pools'])) ?? tournamentOf(one(duty?.['matches'])),
  );
};

const workshopIsPublic: Check = async (supabase, id) => {
  const select = 'status, workshops(status, events(status))';
  const read = ['workshop_sessions', select, 'alert Workshop session'] as const;
  const session = await readRow(supabase, read, id);
  // A cancelled session rings for nobody. Cancelling keeps its seats confirmed, and removes no
  // follower's alert: so the alert is stopped here, when it fires.
  if (session?.['status'] === 'cancelled') return false;
  const workshop = one(session?.['workshops']);
  return (
    PUBLIC_WORKSHOP_STATUSES.includes(String(workshop?.['status'])) &&
    eventRings(one(workshop?.['events']))
  );
};

/**
 * A moved session's notice: news only for a published Workshop of a public Event that is not a
 * TEST Event (`isWorkshopNews`, operator rulings 2026-11-09). A cancelled or deleted session
 * tells nobody it moved.
 */
const workshopMoveIsNews: Check = async (supabase, id) => {
  const read = ['workshop_sessions', `status, ${WORKSHOP_NEWS_EMBED}`, 'moved session'] as const;
  const session = await readRow(supabase, read, id);
  return session?.['status'] !== 'cancelled' && isWorkshopNews(session?.['workshops'] as never);
};

/**
 * What each kind is about, so what must be public when it fires; null = not checked here. Every
 * kind is named: a new one fails the typecheck until it is placed here, so none rings by default.
 */
const CHECKS: Record<NotificationKind, Check | null> = {
  match_starting: boutIsPublic,
  match_next: boutIsPublic,
  follow_match_starting: boutIsPublic,
  follow_match_next: boutIsPublic,
  referee_starting: dutyIsPublic,
  referee_next: dutyIsPublic,
  follow_referee_starting: dutyIsPublic,
  follow_referee_next: dutyIsPublic,
  follow_workshop_starting: workshopIsPublic,
  // The lock message (ruling 186): held for a draft, sent again as it goes to published or running
  // (`lockedDutiesPublished`).
  assignment_changed: dutyIsPublic,
  // The booking's own alert (ruling 210): the same bar as a follower's.
  workshop_starting: workshopIsPublic,
  workshop_moved: workshopMoveIsNews,
  referee_duty_moved: dutyMoveIsNews,
  workshop_cancelled: null,
  // A draft tells nobody, as when it moves (ruling 1866).
  waitlist_promoted: workshopIsPublic,
  exchange_edit_rejected: null,
  exchange_edit_approved: null,
  organizer_broadcast: null,
  organizer_published_event: null,
  // Checked when queued: a public Tournament of a public Event (`resultsPublished`, rulings 196,
  // 197). Held here, a refused notice would keep its job id and swallow the later send for a day.
  results_published: null,
  // Checked when queued, on the same bar (swiss-round-context.ts, ruling 198).
  swiss_round_published: null,
  // Checked when queued, on the same bar (`pool-round-notice.ts`).
  pool_round_drawn: null,
  // To the organisers of their own Event, draft and test Events included: nothing to check.
  bracket_not_filled: null,
  final_places_wait: null,
  winner_decision: null,
  referee_replaced: null,
  // Checked when queued (`referee-change-notice.ts`): the duty's row is gone when this is sent.
  referee_duty_removed: null,
  // FightBook: a private arrangement between two fighters, never public; nothing to check.
  spar_request_received: null,
  spar_agreed: null,
  spar_cancelled: null,
  spar_marked_done: null,
  spar_flag_raised: null,
  spar_call_answered: null,
  spar_call_picked: null,
  spar_starting: null,
  // Checked when queued: a standard, public Event (`recap-ready.worker.ts`, ruling 1913). Held here, a refused
  // notice would keep its job id and swallow the next hour's.
  recap_ready: null,
};

export async function isPublicAlert(
  supabase: SupabaseService,
  job: Pick<ScheduledNotificationJob, 'kind' | 'entityId'>,
): Promise<boolean> {
  const check = CHECKS[job.kind];
  return check ? check(supabase, job.entityId) : true;
}
