/**
 * How a queued clock press goes to the server, and the order of a bout's rows
 * in one send (operator rulings 11 to 14 of the quick-win list, and the two of
 * 2026-10-10).
 *
 * The door is `POST /matches/:id/clock` with the press's id and its two times
 * (`ClockService.latePress` on the server). The server takes each press once,
 * and answers a press that is already true as done.
 */
import { fetchRenewingLogin, type components } from '@myclash/api-client';
import { holdsItsBout, isTap, kindOf, ordersKindOf, type OrdersPair, type OutboxEntry } from './db';
import { pressTimes, tabletTime, type TabletTime } from './press-age';

/** The server's word for "another press was saved in the same moment": send it again later. */
export const CLOCK_ROW_COLLIDED = 'clock_row_collided';

/** The body of the clock door, as the API's own schema types it. */
export type ClockPressBody = components['schemas']['ClockActionDto'];

/**
 * What a queued clock press says to the server: its id and its two times, built at EVERY send.
 * A Start also names the copy of the rules its screen showed, and, beside it only, that it was
 * pressed with no network (`startCopyOf`): a flag alone changes nothing on the server, and a
 * server of before refuses either key.
 */
export function pressBody(entry: OutboxEntry, now: TabletTime = tabletTime()): ClockPressBody {
  const startedUnder = entry.pressAction === 'start' ? entry.startedUnder : undefined;
  return {
    action: entry.pressAction!,
    clientUuid: entry.clientUuid,
    ...pressTimes(entry, now),
    ...(startedUnder ? { startedUnder } : {}),
    ...(startedUnder && entry.startNetwork === 'none' ? { pressedWithoutNetwork: true } : {}),
  };
}

export function postPress(
  apiUrl: string,
  entry: OutboxEntry,
  now: TabletTime = tabletTime(),
): Promise<Response> {
  return fetchRenewingLogin(apiUrl, `/api/v1/matches/${entry.matchId}/clock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(pressBody(entry, now)),
  });
}

/** The body of the two round doors, as the API's own schema types it. */
export type RoundPressBody = components['schemas']['RoundPressDto'];
/** The end door's body: the press, and "Duel lost" (`lost`, slice 6, call 11). */
export type RoundEndBody = components['schemas']['RoundEndDto'];

/**
 * What a queued round press says to the server: its id, the round it opens or
 * ends, and its two times. The times are built at EVERY send: the server reads
 * only how long ago the press was made. An end that names who lost the duel
 * says so (`lost`); an advance never does: its door is strict.
 */
export function roundPressBody(
  entry: OutboxEntry,
  now: TabletTime = tabletTime(),
): RoundPressBody | RoundEndBody {
  const body = { clientUuid: entry.clientUuid, round: entry.round, ...pressTimes(entry, now) };
  return entry.roundAction === 'end' && entry.lost ? { ...body, lost: entry.lost } : body;
}

/**
 * How a queued "Start round N" or "End round" goes to the server:
 * `POST /matches/:id/rounds/advance` or `/rounds/end`. The server takes each
 * press once, and answers one that is already true as done.
 */
export function postRoundPress(
  apiUrl: string,
  entry: OutboxEntry,
  now: TabletTime = tabletTime(),
): Promise<Response> {
  const door = entry.roundAction === 'end' ? 'end' : 'advance';
  return fetchRenewingLogin(apiUrl, `/api/v1/matches/${entry.matchId}/rounds/${door}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(roundPressBody(entry, now)),
  });
}

/** The body of the level step's door, as the API's own schema types it. */
export type LevelPressBody = components['schemas']['LevelPressDto'];

/**
 * What a queued step of a level bout says to the server: its id, the round it
 * was tapped in, the steps the round had taken before it, and its two times,
 * built at every send. What the step is, and the time it gives, are the
 * server's to work out: they stay on the tablet.
 */
export function levelPressBody(entry: OutboxEntry, now: TabletTime = tabletTime()): LevelPressBody {
  return {
    clientUuid: entry.clientUuid,
    round: entry.round,
    step: entry.level?.step,
    ...pressTimes(entry, now),
  };
}

/**
 * How a queued "Extra time" or "Sudden death" goes to the server:
 * `POST /matches/:id/level-resolution/advance`. The server takes each step
 * once, answers one another tablet took as done, and answers with the clock.
 */
export function postLevelPress(
  apiUrl: string,
  entry: OutboxEntry,
  now: TabletTime = tabletTime(),
): Promise<Response> {
  const door = `/api/v1/matches/${entry.matchId}/level-resolution/advance`;
  return fetchRenewingLogin(apiUrl, door, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(levelPressBody(entry, now)),
  });
}

/**
 * The send time a queued hit or card carries beside its own time
 * (`occurredAt`): that time plus its age. The server reads the age and nothing
 * else. When the hit or the card decides the bout, the server stops the clock
 * by itself, that long ago and not at the time the queue arrives.
 */
export function sentAtOf(entry: OutboxEntry, now: TabletTime = tabletTime()): string {
  return pressTimes(entry, now).sentAt;
}

/** A change of fighter's bout, team and turn: the changes that are one change on the server. */
const turnOf = (entry: OutboxEntry) =>
  `${entry.matchId}/${entry.lineup?.teamId}/${entry.lineup?.turn}`;

/** Why a row is not sent in this pass, when it must wait for a row before it. */
export type Waits =
  /** A row of its bout is held in the inbox. Nothing is tried, nothing is counted. */
  | 'behind-held'
  /**
   * A change of fighter behind an earlier change of its bout, team and turn that this pass did not
   * send. Nothing is tried, nothing is counted: it goes once that row is answered.
   */
  | 'behind-own-turn'
  /** A row of its bout before it was not sent in this pass: it meets that row's end. */
  | 'failed'
  | 'offline';

/** Does this row of declared orders name the pair it replaces ("Enter again")? A skip names none. */
const replacesAPair = ({ orders }: OutboxEntry): boolean =>
  ordersKindOf(orders) === 'pair' && !!(orders as OrdersPair).replaces;

/**
 * The order of each bout's rows within one pass of the queue.
 *
 * The server judges a press against the bout as it is when the press arrives.
 * A hit is refused on a bout nobody started, and an End names the winner from
 * the hits the server holds. So:
 *
 *   - While a row of a bout is HELD (the server refused it), every row of
 *     that bout waits. A Retry or a Discard of the held row, in the inbox,
 *     frees them. Other bouts go on. Ruled for a press first, then for a hit
 *     and a card (operator, 2026-10-10): an End sent past a held hit ended
 *     the bout on the server without that hit.
 *   - A press that could not be sent (no network, a server fault) stops the
 *     rows of its bout behind it for this pass.
 *   - A press never passes a hit or a card of its bout that could not be sent.
 *
 * A round press ("Start round N", "End round") is a press here: the hits of
 * round 2 must not reach the server before round 2 is open there.
 *
 * A hit behind a hit that could not be sent still goes, as before: two hits
 * do not depend on each other.
 *
 * A change of fighter (a row that does not hold its bout) stands apart: no row
 * of its bout holds it back, and it holds back none, held or unsent (ruling
 * 1192). Only a later change of its own bout, team and turn waits behind it
 * (`behind-own-turn`): the server takes no correction before the tap it
 * corrects is answered (0296), whatever that tap met in this pass.
 *
 * Declared orders (slice 5) do not hold their bout either: held, they hold back nothing, and they
 * wait for nothing. Unsent, a pair that names `replaces` ("Enter again") is never passed by a press
 * (Call 31): the server refuses it after the Start, so the Start reaches the server after it. A
 * first pair and a skip make nothing wait: the server stores a first pair after the Start too, and
 * writes the skip's mark whatever the bout's status (0301). The hits pass them all, as a hit passes
 * a hit.
 */
export class BoutOrder {
  private readonly unsent = new Map<string, { press: boolean; outcome: 'failed' | 'offline' }>();
  /** The bout, team and turn of each change of fighter this pass did not send. */
  private readonly unsentTurns = new Set<string>();

  /** `held`: the bouts that hold a refused row when the pass starts. */
  constructor(private readonly held: Set<string>) {}

  waits(entry: OutboxEntry): Waits | null {
    if (kindOf(entry) === 'lineup') {
      return this.unsentTurns.has(turnOf(entry)) ? 'behind-own-turn' : null;
    }
    // Declared orders wait for nothing (slice 5): they have no turn.
    if (!holdsItsBout(entry)) return null;
    if (this.held.has(entry.matchId)) return 'behind-held';
    const before = this.unsent.get(entry.matchId);
    if (!before) return null;
    return before.press || isTap(entry) ? before.outcome : null;
  }

  /** What became of a row this pass sent. */
  note(entry: OutboxEntry, outcome: 'sent' | 'held' | 'failed' | 'offline'): void {
    if (kindOf(entry) === 'lineup') {
      if (outcome === 'failed' || outcome === 'offline') this.unsentTurns.add(turnOf(entry));
      return;
    }
    const press = isTap(entry);
    // Held declared orders hold nothing of their bout (Call 17). An unsent "Enter again" pair is
    // noted as a hit is (no press), so a later tap of its bout, the Start, waits this pass (Call 31).
    if (outcome === 'held' && holdsItsBout(entry)) this.held.add(entry.matchId);
    if (outcome !== 'failed' && outcome !== 'offline') return;
    if (kindOf(entry) === 'orders' && !replacesAPair(entry)) return;
    const before = this.unsent.get(entry.matchId);
    this.unsent.set(entry.matchId, { press: press || before?.press === true, outcome });
  }
}
