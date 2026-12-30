/** The words of a winner the table decided by hand, and of its take-back (rulings 2056, 2058). */
import { bilingual, withSubject, type NoticeEmailText } from './notice-texts';

/** A bout the head referee decided, as its notices name it. */
export interface DecidedBout {
  bout: string;
  winner: string;
  loser: string;
}

/** To the Event's organisers: the table gave a bout to one side by hand (ruling 2056). */
export function winnerDecided(bout: DecidedBout): NoticeEmailText {
  return withSubject({
    title: bilingual('notices.winnerDecided.title'),
    body: bilingual('notices.winnerDecided.body', { ...bout }),
  });
}

/** To the same: the table undid it, with Re-open or Reset (ruling 2058). */
export function decisionCancelled(bout: DecidedBout): NoticeEmailText {
  return withSubject({
    title: bilingual('notices.decisionCancelled.title'),
    body: bilingual('notices.decisionCancelled.body', { ...bout }),
  });
}
