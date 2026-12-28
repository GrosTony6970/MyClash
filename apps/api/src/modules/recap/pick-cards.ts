/**
 * Which cards of a recap are shown, and which place and which win are the best ones. The places and the wins come
 * as lists of candidates, so that a Fighter's own and those of her team are compared alike.
 */
import type { RecapCard, RecapPlace } from '@myclash/types/recap';

/** What is true of a person, a card for each kind at most. */
export type RecapCards = Partial<Record<RecapCard['kind'], RecapCard>>;

type CardOf<Kind extends RecapCard['kind']> = Extract<RecapCard, { kind: Kind }>;

/** The cover is the page's own: a recap is five cards at most. */
const MOST = 4;

/** The first four that are true, in the order of the design's table. The best number is one card (ruling 1916). */
export function pickCards(cards: RecapCards): RecapCard[] {
  return [
    cards.places,
    cards.bestWin,
    cards.crew,
    cards.taught,
    cards.workshops,
    cards.teammates,
    cards.winsInARow ?? cards.points,
    cards.peopleMet,
    cards.timeAtPiste,
    cards.medalBouts,
    cards.thankYou,
    cards.practice,
  ]
    .filter((card) => card !== undefined)
    .slice(0, MOST);
}

/** A place in one Tournament; `depth` is the `boutDepth` of the furthest bout fought there. */
export interface PlaceCandidate {
  place: RecapPlace;
  depth: number;
}

/**
 * The best place first: the smaller number, and of two equal ones the one among more entrants. A Tournament whose
 * places were never decided comes after, the one she went furthest in first.
 */
function bestPlaceFirst(one: PlaceCandidate, other: PlaceCandidate): number {
  const [a, b] = [one.place, other.place];
  if (a.place === null && b.place === null) return other.depth - one.depth;
  if (a.place === null || b.place === null) return a.place === null ? 1 : -1;
  return a.place - b.place || (b.of ?? 0) - (a.of ?? 0);
}

/** No candidate, no card. */
export function placesCard(candidates: readonly PlaceCandidate[]): CardOf<'places'> | undefined {
  const [best, ...others] = [...candidates].sort(bestPlaceFirst).map(({ place }) => place);
  return best && { kind: 'places', best, others };
}

/** A win that can be the best one; `depth` is its `boutDepth`, under zero outside a bracket. */
export interface WinCandidate {
  depth: number;
  card: CardOf<'bestWin'>;
}

const marginOf = ({ card }: WinCandidate) => card.hers - card.other;
const instantOf = ({ card }: WinCandidate) => (card.at === null ? 0 : Date.parse(card.at));

/**
 * The best win (ruling 1915): the furthest in a bracket; with none in a bracket, the largest margin; and of two
 * equal ones, the later.
 */
export function bestWinOf<Win extends WinCandidate>(wins: readonly Win[]): Win | undefined {
  const [best] = [...wins].sort(
    (one, other) =>
      other.depth - one.depth ||
      (one.depth < 0 ? marginOf(other) - marginOf(one) : 0) ||
      instantOf(other) - instantOf(one),
  );
  return best;
}
