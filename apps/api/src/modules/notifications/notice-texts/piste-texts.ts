/**
 * The wording of the alerts that read a piste (rulings 1701 to 1708). The other notices, and the two
 * languages side by side, are `notice-texts.ts`'s. A piste is said as the organiser named it.
 */
import { bilingual, or, type NoticeText } from './notice-texts';

/** `before`: always two or more (`lateBy`), so its sentence is plural in both languages. */
export function matchLate(piste: string | null, before: number): NoticeText {
  return {
    title: bilingual('notices.matchLate.title'),
    body: bilingual('notices.matchLate.body', {
      piste: or(piste, 'notices.matchLate.yourPiste'),
      before,
    }),
  };
}

export function matchNext(piste: string | null, bout: string | null): NoticeText {
  return {
    title: bilingual('notices.matchNext.title'),
    body: bilingual('notices.matchNext.body', {
      piste: or(piste, 'notices.matchNext.yourPiste'),
      bout: or(bout, 'notices.matchNext.yourMatch'),
    }),
  };
}
