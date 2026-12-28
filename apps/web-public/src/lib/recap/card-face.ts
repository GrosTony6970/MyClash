/**
 * The faces of a recap: the cover, made here, and a face for each card of the server's answer (rulings 1900 to 1926).
 * Pure.
 */
import type { Locale } from '@myclash/i18n/runtime';
import { formatLongDateRange } from '@myclash/time';
import type { RecapAnswer, RecapCard } from '@myclash/types/recap';
import type { Translator } from '@myclash/ui';
import { faceOf, type CardFace } from '../picture/card-face';
import { crewPlaceOf, draftOf, joined, type Words } from './card-words';

export { ordinalOf } from './card-words';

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

const CREW_BOUTS = {
  piste: ['recap.cover.refereedOne', 'recap.cover.refereed'],
  table: ['recap.cover.atTableOne', 'recap.cover.atTable'],
  both: ['recap.cover.crewOne', 'recap.cover.crew'],
} as const;

/** What her own card says of the crew. With no such card nothing says where she was: "in the crew" is true of all. */
function crewOf({ did, cards }: ReadyRecap, { say }: Words): string {
  const card = cards.find((one) => one.kind === 'crew');
  const [one, many] = CREW_BOUTS[card ? crewPlaceOf(card) : 'both'];
  return did.crewBouts === 1 ? say(one) : say(many, { count: did.crewBouts });
}

/** What she did, in a few words. A 0 is left out: it can also mean "not read". */
function didOf(answer: ReadyRecap, words: Words): string {
  const { say } = words;
  const { bouts, weapons, crewBouts, followed, taught } = answer.did;
  const fought =
    bouts === 1 ? say('recap.cover.boutsOne') : say('recap.cover.bouts', { count: bouts });
  return joined(
    bouts > 0 && [fought, ...weapons].join(', '),
    crewBouts > 0 && crewOf(answer, words),
    followed === 1 && say('recap.cover.followedOne'),
    followed > 1 && say('recap.cover.followed', { count: followed }),
    taught === 1 && say('recap.cover.taughtOne'),
    taught > 1 && say('recap.cover.taught', { count: taught }),
  );
}

const nameOf = ({ givenName, familyName }: ReadyRecap['person']) =>
  `${givenName} ${familyName}`.trim();

function coverOf(answer: ReadyRecap, words: Words, brand: string): CardFace {
  const { event, person } = answer;
  const dates = formatLongDateRange(event.startDate, event.endDate, words.locale);
  return faceOf(
    {
      kicker: [event.name, dates].filter(Boolean).join('\n'),
      sentence: words.reader,
      detail: didOf(answer, words),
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
  const reader = nameOf(person);
  const words: Words = { say, t, locale, timezone: event.timezone, reader };
  const foot = { left: [reader, event.name], right: t('app.name') };
  return [
    coverOf(answer, words, foot.right),
    ...cards.map((card, at) =>
      faceOf(draftOf(card, words), { ground: groundOf(card, at), portrait: false, foot }),
    ),
  ];
}
