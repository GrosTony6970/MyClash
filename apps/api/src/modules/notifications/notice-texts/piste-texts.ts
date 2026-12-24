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

/** To who follows `fighter`. */
export function followLate(
  fighter: string | undefined,
  piste: string | null,
  before: number,
): NoticeText {
  return {
    title: bilingual('notices.followLate.title'),
    body: bilingual('notices.followLate.body', {
      fighter: or(fighter, 'notices.followLate.aFighter'),
      piste: or(piste, 'notices.followLate.theirPiste'),
      before,
    }),
  };
}

export function followNext(
  fighter: string | undefined,
  piste: string | null,
  bout: string | null,
): NoticeText {
  return {
    title: bilingual('notices.followNext.title'),
    body: bilingual('notices.followNext.body', {
      fighter: or(fighter, 'notices.followNext.aFighter'),
      piste: or(piste, 'notices.followNext.theirPiste'),
      bout: or(bout, 'notices.followNext.theirMatch'),
    }),
  };
}

interface Duty {
  /** The role's name, never the id a duty stores. */
  role: string | null | undefined;
  /** The bout of a duty that has one bout; null for a Pool or a round. */
  bout: string | null | undefined;
  piste: string | null;
}

export function refereeLate({ role, bout, piste, before }: Duty & { before: number }): NoticeText {
  const values = {
    role: or(role, 'notices.refereeLate.yourDuty'),
    piste: or(piste, 'notices.refereeLate.yourPiste'),
    before,
  };
  return {
    title: bilingual('notices.refereeLate.title'),
    body: bout
      ? bilingual('notices.refereeLate.bodyForBout', { ...values, bout })
      : bilingual('notices.refereeLate.body', values),
  };
}

export function refereeNext({ role, bout, piste }: Duty): NoticeText {
  const values = {
    role: or(role, 'notices.refereeNext.yourDuty'),
    piste: or(piste, 'notices.refereeNext.yourPiste'),
  };
  return {
    title: bilingual('notices.refereeNext.title'),
    body: bout
      ? bilingual('notices.refereeNext.bodyForBout', { ...values, bout })
      : bilingual('notices.refereeNext.body', values),
  };
}

/** To who follows `referee`. */
export function followRefereeLate(late: {
  referee: string | undefined;
  bout: string | null | undefined;
  piste: string | null;
  before: number;
}): NoticeText {
  const values = {
    referee: or(late.referee, 'notices.followRefereeLate.aReferee'),
    piste: or(late.piste, 'notices.followRefereeLate.theirPiste'),
    before: late.before,
  };
  return {
    title: bilingual('notices.followRefereeLate.title'),
    body: late.bout
      ? bilingual('notices.followRefereeLate.bodyForBout', { ...values, bout: late.bout })
      : bilingual('notices.followRefereeLate.body', values),
  };
}

export function followRefereeNext(
  referee: string | undefined,
  piste: string | null,
  bout: string | null | undefined,
): NoticeText {
  const values = {
    referee: or(referee, 'notices.followRefereeNext.aReferee'),
    piste: or(piste, 'notices.followRefereeNext.theirPiste'),
  };
  return {
    title: bilingual('notices.followRefereeNext.title'),
    body: bout
      ? bilingual('notices.followRefereeNext.bodyForBout', { ...values, bout })
      : bilingual('notices.followRefereeNext.body', values),
  };
}
