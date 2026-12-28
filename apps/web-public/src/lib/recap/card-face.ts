/**
 * The faces of a recap: the cover, made here, and a face for each card of the server's answer (rulings 1900 to 1926).
 * `drawCard` places the words of a face, and a screen reader gets the same ones in `alt`. Pure.
 */
import type { Locale } from '@myclash/i18n/runtime';
import { formatDateRange } from '@myclash/time';
import type { RecapAnswer, RecapCard, RecapDid } from '@myclash/types/recap';
import type { Translator } from '@myclash/ui';
import { draftOf, joined, type CardWords, type Draft, type Words } from './card-words';

export { ordinalOf } from './card-words';

export interface CardFace extends CardWords {
  ground: 'red' | 'paper' | 'ink' | 'gold';
  foot: { left: string[]; right: string };
  /** The cover alone. */
  portrait: boolean;
  /** Every word of the card, in reading order. */
  alt: string;
}

type ReadyRecap = Extract<RecapAnswer, { ready: true }>;

/** After the cover, which is red. */
const GROUNDS = ['red', 'paper', 'ink', 'red'] as const;
const LAST_MEDAL = 3;

/** A medal is gold in its place, and the other cards keep theirs. */
function groundOf(card: RecapCard, at: number): CardFace['ground'] {
  const place = card.kind === 'places' ? card.best.place : null;
  if (place !== null && place <= LAST_MEDAL) return 'gold';
  return GROUNDS[at % GROUNDS.length] ?? 'red';
}

function faceOf(draft: Draft, rest: Pick<CardFace, 'ground' | 'foot' | 'portrait'>): CardFace {
  const words = { big: '', suffix: '', detail: '', rows: [], line: null, ...draft };
  const said = [
    ...words.kicker.split('\n'),
    [words.big + words.suffix, words.sentence].filter(Boolean).join(' '),
    words.detail,
    ...words.rows.map(({ left, right }) => [left, right].filter(Boolean).join(', ')),
    rest.foot.left.join(', '),
    rest.foot.right,
  ];
  // A sentence that has its full stop gets no second one.
  const alt = said.filter(Boolean).map((part) => part.replace(/\.$/, ''));
  return { ...words, ...rest, alt: alt.join('. ') };
}

/** What she did, in a few words. A 0 is left out: it can also mean "not read". */
function didOf({ bouts, weapons, crewBouts, followed, taught }: RecapDid, { say }: Words): string {
  const fought =
    bouts === 1 ? say('recap.cover.boutsOne') : say('recap.cover.bouts', { count: bouts });
  return joined(
    bouts > 0 && [fought, ...weapons].join(', '),
    crewBouts === 1 && say('recap.cover.crewOne'),
    crewBouts > 1 && say('recap.cover.crew', { count: crewBouts }),
    followed === 1 && say('recap.cover.followedOne'),
    followed > 1 && say('recap.cover.followed', { count: followed }),
    taught === 1 && say('recap.cover.taughtOne'),
    taught > 1 && say('recap.cover.taught', { count: taught }),
  );
}

const nameOf = ({ givenName, familyName }: ReadyRecap['person']) =>
  `${givenName} ${familyName}`.trim();

function coverOf({ event, person, did }: ReadyRecap, words: Words, brand: string): CardFace {
  // The two days are the Event's own already, with no hour: a zone would move them (`schedule-days.ts`).
  const dates = formatDateRange(event.startDate, event.endDate, words.locale, undefined, 'UTC');
  return faceOf(
    {
      kicker: [event.name, dates].filter(Boolean).join('\n'),
      sentence: nameOf(person),
      detail: didOf(did, words),
    },
    {
      ground: 'red',
      portrait: true,
      foot: { left: person.club ? [person.club] : [], right: brand },
    },
  );
}

/** `say` holds the words of `recap`; `t` the shared ones, for the rounds (`common.round.*`) and the name of the app. */
export function facesOf(
  answer: ReadyRecap,
  say: Translator,
  t: Translator,
  locale: Locale,
): CardFace[] {
  const { event, person, cards } = answer;
  const words: Words = { say, t, locale, timezone: event.timezone };
  const foot = { left: [nameOf(person), event.name], right: t('app.name') };
  return [
    coverOf(answer, words, foot.right),
    ...cards.map((card, at) =>
      faceOf(draftOf(card, words), { ground: groundOf(card, at), portrait: false, foot }),
    ),
  ];
}
