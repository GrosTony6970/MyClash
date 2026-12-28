/**
 * What each kind of card says, in the reader's language (rulings 1900 to 1926): the server's values in, words out.
 * Pure. `card-face.ts` adds what every card has: its ground, its foot, its `alt`.
 *
 * A card says only what its value holds: a number that is not known, or a 0 that can mean "not read", is left out.
 */
import type { Locale } from '@myclash/i18n/runtime';
import { formatDate, formatDateTime, formatMinuteSpan } from '@myclash/time';
import type { RecapCard, RecapPlace, RecapScoreLine, RecapStage } from '@myclash/types/recap';
import { buildBoutFlow, roundLabel, type Translator } from '@myclash/ui';

type CardOf<Kind extends RecapCard['kind']> = Extract<RecapCard, { kind: Kind }>;

/** The words of one card, and the line of its score. */
export interface CardWords {
  /** The small line at the top; on the cover two, the Event and its dates, with a line break between them. */
  kicker: string;
  /** "12", "7–2", "5 h 10"; '' on the cover, and on a places card with no place. */
  big: string;
  /** "th", "e", "re"; '' otherwise. */
  suffix: string;
  /** "of 42 Fighters"; on the cover the name. */
  sentence: string;
  /** '' when there is none. */
  detail: string;
  /** Four at most. */
  rows: { left: string; right: string }[];
  /** The score after each event, from the start; null when there is none to draw. */
  line: { hers: number[]; other: number[] } | null;
}

/** What a kind of card has to say: the parts it leaves out are empty. */
export type Draft = Pick<CardWords, 'kicker' | 'sentence'> &
  Partial<CardWords> & {
    /** What a screen reader says in place of the rows, when the card has no room for all of them. */
    saidRows?: string[];
  };

export interface Words {
  /** The words of `recap`. */
  say: Translator;
  /** The shared ones. */
  t: Translator;
  locale: Locale;
  /** The Event's own: every hour and every day of a bout is read on its clock. */
  timezone: string;
  /** The name of the person whose recap it is. */
  reader: string;
}

const MOST_ROWS = 4;
/** Two on a line. */
const MOST_NAMES = 2 * MOST_ROWS;

export const joined = (...parts: (string | false | null | undefined)[]) =>
  parts.filter(Boolean).join(' · ');

const ENGLISH_SUFFIX: Record<string, string> = { one: 'st', two: 'nd', few: 'rd' };
const englishOrdinal = new Intl.PluralRules('en', { type: 'ordinal' });

/** French counts "1re place": the word is "place", so it says nothing of the person. */
export function ordinalOf(place: number, locale: Locale): { digits: string; suffix: string } {
  const suffix =
    locale === 'fr'
      ? place === 1
        ? 're'
        : 'e'
      : (ENGLISH_SUFFIX[englishOrdinal.select(place)] ?? 'th');
  return { digits: String(place), suffix };
}

/** A bout for third place has the final's own token in a single elimination: `bronze` is asked first. */
const roundOf = ({ token, bronze }: RecapStage, t: Translator) =>
  bronze ? t('common.bracket.bronzeMatch') : roundLabel(token, t);

/** How far she went: the round by its usual name, else the phase. '' when no word names it. */
function reachedOf(reached: RecapStage | null, { say, t }: Words): string {
  if (!reached) return '';
  if (/^S\d+$/.test(reached.token ?? '')) return say('recap.places.inSwiss');
  return roundOf(reached, t) ?? (reached.pool === null ? '' : say('recap.places.inPools'));
}

const MEDALS = ['recap.places.gold', 'recap.places.silver', 'recap.places.bronze'];

function otherPlaceOf(place: RecapPlace, words: Words): CardWords['rows'][number] {
  const { digits, suffix } = ordinalOf(place.place ?? 0, words.locale);
  const ordinal = digits + suffix;
  const right =
    place.of === null
      ? ordinal
      : words.say('recap.places.row', { place: ordinal, count: place.of });
  return {
    left: place.tournament,
    right: place.place === null ? reachedOf(place.reached, words) : right,
  };
}

function placesDraft({ best, others }: CardOf<'places'>, words: Words): Draft {
  const { say, locale } = words;
  const { team, place, of: count } = best;
  const card = {
    kicker: best.tournament,
    rows: others.slice(0, MOST_ROWS).map((other) => otherPlaceOf(other, words)),
  };
  const withTeam = team && say('recap.withTeam', { team });
  const reached = reachedOf(best.reached, words);
  if (place === null) return { ...card, sentence: reached, detail: withTeam ?? '' };

  const { digits: big, suffix } = ordinalOf(place, locale);
  const medal = MEDALS[place - 1];
  if (medal) {
    const among = team ? 'recap.places.amongTeams' : 'recap.places.amongFighters';
    return {
      ...card,
      big,
      suffix,
      sentence: team ? say('recap.places.medalWithTeam', { medal: say(medal), team }) : say(medal),
      detail: count === null ? '' : say(among, { count }),
    };
  }
  const of = team ? 'recap.places.ofTeams' : 'recap.places.ofFighters';
  return {
    ...card,
    big,
    suffix,
    sentence: count === null ? '' : say(of, { count }),
    detail: joined(reached, withTeam),
  };
}

/** Left out when it does not end on the printed score: a result put by hand (ruling 1915) moves no line. */
function lineOf({ hers, other, line }: CardOf<'bestWin'>): CardWords['line'] {
  if (!line) return null;
  const { points } = buildBoutFlow({
    exchanges: line.exchanges.map((row, at) => ({ ...row, id: String(at), voided: false })),
    penalties: line.penalties.map((row) => penaltyRowOf(row)),
    redSideId: 'hers',
    blueSideId: 'other',
    matchFormat: line.matchFormat,
    phaseType: line.phaseType,
    endReason: line.endReason,
    roundsRun: false,
  });
  const last = points.at(-1);
  if (last?.red !== hers || last.blue !== other) return null;
  return { hers: points.map(({ red }) => red), other: points.map(({ blue }) => blue) };
}

type FlowPenalty = Parameters<typeof buildBoutFlow>[0]['penalties'][number];

/** The server sends whose card it is and what it cost. The rest is the row's shape: the score reads none of it. */
const penaltyRowOf = (row: RecapScoreLine['penalties'][number]): FlowPenalty => ({
  id: String(row.sequence),
  sequence: row.sequence,
  registration_id: row.side === 'red' ? 'hers' : 'other',
  team_id: null,
  card: 'yellow',
  source: 'direct',
  short_name: null,
  reason: null,
  score_delta: row.scoreDelta,
  causes_match_forfeit: false,
  voided: false,
  occurred_at: row.occurredAt,
});

/** Never the word "points": the two numbers can be rounds or duels, and nothing here says which. */
function bestWinDraft(card: CardOf<'bestWin'>, { say, t, locale, timezone }: Words): Draft {
  const { stage, at, weapon, team } = card;
  const where = stage && (roundOf(stage, t) ?? stage.pool);
  const day = formatDate(
    at,
    locale,
    where ? { weekday: 'long' } : { day: 'numeric', month: 'long' },
    timezone,
  );
  const when = day && say('recap.bestWin.day', { day });
  const both = where && day && say('recap.bestWin.stageAndDay', { stage: where, day });
  const sentence = both || where || when;
  return {
    kicker: say('recap.bestWin.title'),
    big: `${card.hers}–${card.other}`,
    sentence: sentence || (weapon ?? ''),
    detail: joined(sentence && weapon, team && say('recap.withTeam', { team })),
    line: lineOf(card),
  };
}

/** Where the crew's bouts were: the cover says it too. */
export const crewPlaceOf = ({ piste, table }: CardOf<'crew'>): 'piste' | 'table' | 'both' =>
  piste > 0 && table > 0 ? 'both' : table > 0 ? 'table' : 'piste';

const CREW_BOUTS = {
  piste: ['recap.crew.refereedOne', 'recap.crew.refereed'],
  table: ['recap.crew.atTableOne', 'recap.crew.atTable'],
  both: ['recap.crew.inCrewOne', 'recap.crew.inCrew'],
} as const;

function crewDraft(card: CardOf<'crew'>, { say }: Words): Draft {
  const { piste, table, bouts, pistes } = card;
  const place = crewPlaceOf(card);
  const [one, many] = CREW_BOUTS[place];
  const onPistes =
    pistes === 1 ? say('recap.crew.pistesOne') : say('recap.crew.pistes', { count: pistes });
  return {
    kicker: say(place === 'table' ? 'recap.crew.titleAtTable' : 'recap.crew.title'),
    big: String(bouts),
    sentence: say(bouts === 1 ? one : many),
    detail: pistes > 0 ? onPistes : '',
    rows:
      place === 'both'
        ? [
            { left: say('recap.crew.piste'), right: String(piste) },
            { left: say('recap.crew.table'), right: String(table) },
          ]
        : [],
  };
}

function taughtDraft({ titles, people }: CardOf<'taught'>, { say }: Words): Draft {
  const withPeople =
    people === 1 ? say('recap.taught.peopleOne') : say('recap.taught.people', { count: people });
  return {
    kicker: say('recap.taught.title'),
    big: String(titles.length),
    sentence: say(titles.length === 1 ? 'recap.taught.workshopsOne' : 'recap.taught.workshops'),
    detail: people > 0 ? withPeople : '',
    rows: titles.slice(0, MOST_ROWS).map((left) => ({ left, right: '' })),
  };
}

function workshopsDraft({ workshops }: CardOf<'workshops'>, { say }: Words): Draft {
  const one = workshops.length === 1;
  return {
    kicker: say('recap.workshops.title'),
    big: String(workshops.length),
    sentence: say(one ? 'recap.workshops.workshopsOne' : 'recap.workshops.workshops'),
    rows: workshops
      .slice(0, MOST_ROWS)
      .map(({ title, instructors }) => ({ left: title, right: instructors.join(', ') })),
  };
}

/** With too many names the last place says how many more there are. The reader is always one of the names. */
function shownNames(names: string[], reader: string): string[] {
  if (names.length <= MOST_NAMES) return names;
  const shown = names.slice(0, MOST_NAMES - 1);
  if (names.includes(reader) && !shown.includes(reader)) shown.splice(-1, 1, reader);
  return [...shown, `+${names.length - shown.length}`];
}

/** Above four names, two share a line. */
function teammatesDraft({ team, names }: CardOf<'teammates'>, { say, reader }: Words): Draft {
  const shown = shownNames(names, reader);
  const perRow = shown.length > MOST_ROWS ? 2 : 1;
  const rows = shown.flatMap((left, at) =>
    at % perRow === 0 ? [{ left, right: perRow === 2 ? (shown[at + 1] ?? '') : '' }] : [],
  );
  return {
    kicker: say('recap.teammates.title'),
    big: String(names.length),
    sentence: say(names.length === 1 ? 'recap.teammates.namesOne' : 'recap.teammates.names'),
    detail: team,
    rows,
    saidRows: names,
  };
}

const winsInARowDraft = ({ wins, bouts }: CardOf<'winsInARow'>, { say }: Words): Draft => ({
  kicker: say('recap.winsInARow.title'),
  big: String(wins),
  sentence: say('recap.winsInARow.wins'),
  detail: say('recap.winsInARow.bouts', { count: bouts }),
});

function pointsDraft({ points, bouts, fastestMs }: CardOf<'points'>, { say }: Words): Draft {
  const seconds = Math.max(1, Math.round((fastestMs ?? 0) / 1000));
  const fastest =
    seconds === 1 ? say('recap.points.fastestOne') : say('recap.points.fastest', { seconds });
  return {
    kicker: say(points === 1 ? 'recap.points.titleOne' : 'recap.points.title'),
    big: String(points),
    sentence:
      bouts === 1 ? say('recap.points.boutsOne') : say('recap.points.bouts', { count: bouts }),
    detail: fastestMs === null ? '' : fastest,
  };
}

function peopleMetDraft(card: CardOf<'peopleMet'>, { say }: Words): Draft {
  const { opponents, firstTime, clubs } = card;
  const newOnes =
    firstTime === opponents
      ? say('recap.peopleMet.allNew')
      : say('recap.peopleMet.someNew', { count: firstTime });
  return {
    kicker: say('recap.peopleMet.title'),
    big: String(opponents),
    sentence: say(opponents === 1 ? 'recap.peopleMet.opponentsOne' : 'recap.peopleMet.opponents'),
    detail: firstTime ? newOnes : '',
    rows: clubs.slice(0, MOST_ROWS).map(({ name, met }) => ({ left: name, right: String(met) })),
  };
}

/** "5 h 10", "5 h", and under one hour "45 min". */
function durationOf(ms: number, { say, locale }: Words): string {
  const all = Math.round(ms / 60_000);
  if (all < 60) return formatMinuteSpan(ms, locale);
  const [hours, minutes] = [Math.floor(all / 60), all % 60];
  if (minutes === 0) return say('recap.duration.hours', { hours });
  const padded = String(minutes).padStart(2, '0');
  return say('recap.duration.hoursAndMinutes', { hours, minutes: padded });
}

const timeAtPisteDraft = ({ ms }: CardOf<'timeAtPiste'>, words: Words): Draft => ({
  kicker: words.say('recap.timeAtPiste.title'),
  big: durationOf(ms, words),
  sentence: words.say('recap.timeAtPiste.sentence'),
});

const MEDAL_BOUTS = {
  final: ['recap.medalBouts.finalsOne', 'recap.medalBouts.finals'],
  third: ['recap.medalBouts.bronzesOne', 'recap.medalBouts.bronzes'],
} as const;

function medalBoutsDraft({ bouts }: CardOf<'medalBouts'>, words: Words): Draft {
  const { say, t, locale, timezone } = words;
  const [first] = bouts;
  const mixed = bouts.some(({ medal }) => medal !== first?.medal);
  const hour = { weekday: 'long', hour: '2-digit', minute: '2-digit' } as const;
  const lines = bouts.map(({ medal, weapon, at }) => {
    const bout = t(medal === 'final' ? 'common.round.final' : 'common.bracket.bronzeMatch');
    return {
      weapon,
      left: mixed ? joined(bout, weapon) : (weapon ?? bout),
      right: formatDateTime(at, locale, hour, timezone),
    };
  });
  const alone = lines.length === 1 ? lines[0] : undefined;
  const [one, many] = MEDAL_BOUTS[first?.medal ?? 'final'];
  return {
    kicker: say('recap.medalBouts.title'),
    big: String(bouts.length),
    sentence: say(mixed ? 'recap.medalBouts.both' : alone ? one : many),
    detail: alone ? joined(alone.weapon, alone.right) : '',
    rows: alone ? [] : lines.slice(0, MOST_ROWS).map(({ left, right }) => ({ left, right })),
  };
}

const thankYouDraft = ({ fighters }: CardOf<'thankYou'>, { say }: Words): Draft => ({
  kicker: say('recap.thankYou.title'),
  big: String(fighters),
  sentence: say(fighters === 1 ? 'recap.thankYou.fightersOne' : 'recap.thankYou.fighters'),
});

function practiceDraft({ ms, others }: CardOf<'practice'>, words: Words): Draft {
  const { say } = words;
  const withOthers =
    others === 1
      ? say('recap.practice.othersOne')
      : say('recap.practice.others', { count: others });
  return {
    kicker: say('recap.practice.title'),
    big: durationOf(ms, words),
    sentence: say('recap.practice.sentence'),
    detail: others > 0 ? withOthers : '',
  };
}

const DRAFTS: { [Kind in RecapCard['kind']]: (card: CardOf<Kind>, words: Words) => Draft } = {
  places: placesDraft,
  bestWin: bestWinDraft,
  crew: crewDraft,
  taught: taughtDraft,
  workshops: workshopsDraft,
  teammates: teammatesDraft,
  winsInARow: winsInARowDraft,
  points: pointsDraft,
  peopleMet: peopleMetDraft,
  timeAtPiste: timeAtPisteDraft,
  medalBouts: medalBoutsDraft,
  thankYou: thankYouDraft,
  practice: practiceDraft,
};

/** The table pairs each kind with its own card, which a lookup by a union cannot show the compiler. */
export const draftOf = (card: RecapCard, words: Words): Draft =>
  (DRAFTS[card.kind] as (card: RecapCard, words: Words) => Draft)(card, words);
