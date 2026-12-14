/**
 * The wording of a referee replaced because a name entered a bout (ADR-016, 2026-12-13). The other
 * notices, and the two languages side by side, are `notice-texts.ts`'s.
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
  outcome: 'replaced' | 'empty' | 'started';
}

const REFEREE_CHANGE_LINE = {
  inIt: {
    replaced: 'notices.refereesChanged.inItReplaced',
    empty: 'notices.refereesChanged.inItEmpty',
    started: 'notices.refereesChanged.inItStarted',
  },
  then: {
    replaced: 'notices.refereesChanged.thenReplaced',
    empty: 'notices.refereesChanged.thenEmpty',
    started: 'notices.refereesChanged.thenStarted',
  },
} as const satisfies Record<string, Record<RefereeChange['outcome'], NoticeKey>>;

/** A phone shows a few lines: the rest is on the board the message opens. */
const REFEREE_CHANGES_SAID = 3;

/** To the Event's organisers: the referees a check replaced, or could not (ADR-016). */
export function refereesChanged(changes: readonly RefereeChange[]): NoticeEmailText {
  const lines = changes.slice(0, REFEREE_CHANGES_SAID).map((change): Line => {
    const key = REFEREE_CHANGE_LINE[change.fightsInIt ? 'inIt' : 'then'][change.outcome];
    const old = or(change.leaving, 'notices.refereesChanged.aReferee');
    const taking = or(change.taking, 'notices.refereesChanged.aReferee');
    return [key, { old, new: taking, unit: change.unit }];
  });
  const more = changes.length - lines.length;
  return withSubject({
    title: bilingual('notices.refereesChanged.title'),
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

/** To the referee taken off a duty he had been told of. */
export function refereeDutyRemoved(unit: string): NoticeEmailText {
  return withSubject({
    title: bilingual('notices.refereeDutyRemoved.title'),
    body: bilingual('notices.refereeDutyRemoved.body', { unit }),
  });
}
