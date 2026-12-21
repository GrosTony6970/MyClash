/**
 * The wording of a referee replaced because a name entered a bout (ADR-016, 2026-12-13), and of a duty
 * whose bouts moved (ruling 1073). The other notices, and the two languages side by side, are
 * `notice-texts.ts`'s.
 */
import {
  bilingual,
  bilingualLines,
  or,
  withSubject,
  type Line,
  type NoticeEmailText,
  type NoticeKey,
} from './notice-texts';
import type { DutyWhen } from './session-when';

/** One referee duty a new name changed, as the organisers read it. */
export interface RefereeChange {
  /** Who fights now; '' when no name is known. */
  leaving: string | null;
  /** Who referees instead; null when nobody does. */
  taking: string | null;
  /** The Tournament and the Pool, round or bout. */
  unit: string;
  /** He fights in that very unit; false: somewhere else at that time. */
  fightsInIt: boolean;
  /** `no_place`: no place of the unit takes the role any more, so nobody replaces them (ruling 1075). */
  outcome: 'replaced' | 'empty' | 'no_place' | 'started';
}

const REFEREE_CHANGE_LINE = {
  inIt: {
    replaced: 'notices.refereesChanged.inItReplaced',
    empty: 'notices.refereesChanged.inItEmpty',
    no_place: 'notices.refereesChanged.inItNoPlace',
    started: 'notices.refereesChanged.inItStarted',
  },
  then: {
    replaced: 'notices.refereesChanged.thenReplaced',
    empty: 'notices.refereesChanged.thenEmpty',
    no_place: 'notices.refereesChanged.thenNoPlace',
    started: 'notices.refereesChanged.thenStarted',
  },
} as const satisfies Record<string, Record<RefereeChange['outcome'], NoticeKey>>;

/** A phone shows a few lines: the rest is on the board the message opens. */
const REFEREE_CHANGES_SAID = 3;

/** What the organiser must do something about is said first. */
const BY_NEED: readonly RefereeChange['outcome'][] = ['started', 'empty', 'no_place', 'replaced'];

/**
 * To the Event's organisers: the referees a check replaced, or could not (ADR-016). The title asks
 * them to look unless every place has its new referee, or is gone from Staffing: there is nothing to
 * look for then (ruling 1075).
 */
export function refereesChanged(changes: readonly RefereeChange[]): NoticeEmailText {
  const inOrder = BY_NEED.flatMap((outcome) => changes.filter((c) => c.outcome === outcome));
  const settled = changes.every(({ outcome }) => outcome === 'replaced' || outcome === 'no_place');
  const lines = inOrder.slice(0, REFEREE_CHANGES_SAID).map((change): Line => {
    const key = REFEREE_CHANGE_LINE[change.fightsInIt ? 'inIt' : 'then'][change.outcome];
    const old = or(change.leaving, 'notices.refereesChanged.aReferee');
    const taking = or(change.taking, 'notices.refereesChanged.aReferee');
    return [key, { old, new: taking, unit: change.unit }];
  });
  const more = changes.length - lines.length;
  return withSubject({
    title: bilingual(
      settled ? 'notices.refereesChanged.title' : 'notices.refereeCheckFailed.title',
    ),
    body: bilingualLines(
      more > 0 ? [...lines, ['notices.refereesChanged.more', { count: more }]] : lines,
    ),
  });
}

/** To the Event's organisers: the referees could not be checked after new names entered bouts. */
export function refereeCheckFailed(): NoticeEmailText {
  return withSubject({
    title: bilingual('notices.refereeCheckFailed.title'),
    body: bilingual('notices.refereeCheckFailed.body'),
  });
}

const DUTY_MOVED = {
  starts: ['notices.refereeDutyMoved.startsAt', 'notices.refereeDutyMoved.startsOn'],
  continues: ['notices.refereeDutyMoved.continuesAt', 'notices.refereeDutyMoved.continuesOn'],
} as const satisfies Record<string, readonly [sameDay: NoticeKey, withDay: NoticeKey]>;

/**
 * To a referee whose bouts moved (ruling 1073). `underWay`: some bout of the duty is fought already.
 * `to`: where the next one is now, null when it has no time any more.
 */
export function refereeDutyMoved(
  unit: string,
  underWay: boolean,
  to: DutyWhen | null,
): NoticeEmailText {
  const [at, on] = DUTY_MOVED[underWay ? 'continues' : 'starts'];
  return withSubject({
    title: bilingual('notices.refereeDutyMoved.title'),
    body: to
      ? bilingual(to.withDay ? on : at, { unit, when: to.when })
      : bilingual('notices.refereeDutyMoved.noTime', { unit }),
  });
}

/** To the referee taken off a duty he had been told of. */
export function refereeDutyRemoved(unit: string): NoticeEmailText {
  return withSubject({
    title: bilingual('notices.refereeDutyRemoved.title'),
    body: bilingual('notices.refereeDutyRemoved.body', { unit }),
  });
}
