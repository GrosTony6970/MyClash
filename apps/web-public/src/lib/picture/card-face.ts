/**
 * What a card says, which leaves MyClash as a picture. Its words are the caller's; `drawCard` places them, and a
 * screen reader gets the same ones in `alt`. Pure.
 */

/** The score after each event, from the start. */
export interface CardLine {
  /** The one on top, the thicker one. */
  hers: number[];
  other: number[];
  /** Nobody won: both have one width. */
  even?: boolean;
}

/** The words of one card, and the line of its score. */
export interface CardWords {
  /** The small line at the top; on the cover of a recap two, the Event and its dates, with a line break between them. */
  kicker: string;
  /** "12", "7–2", "5 h 10"; '' on the cover, and on a card with no number. */
  big: string;
  /** "th", "e", "re"; '' otherwise. */
  suffix: string;
  /** "of 42 Fighters"; on the cover the name. With line breaks of its own it fills the card in place of a number. */
  sentence: string;
  /** The sentence holds a name: it takes a smaller type before it is cut. */
  wholeSentence?: boolean;
  /** "7–6" under a sentence that fills the card; '' otherwise. */
  score: string;
  /** '' when there is none. */
  detail: string;
  /** Four at most on a recap; a series of duels has six. */
  rows: { left: string; right: string }[];
  /** Null when there is none to draw. */
  line: CardLine | null;
}

/** What a kind of card has to say: the parts it leaves out are empty. */
export type Draft = Pick<CardWords, 'kicker' | 'sentence'> &
  Partial<CardWords> & {
    /** What a screen reader says in place of the rows, when the card has no room for all of them. */
    saidRows?: string[];
  };

export interface CardFace extends CardWords {
  ground: 'red' | 'paper' | 'ink' | 'gold';
  foot: { left: string[]; right: string };
  /** The cover of a recap alone. */
  portrait: boolean;
  /** Every word of the card, in reading order. */
  alt: string;
}

export function faceOf(
  { saidRows, ...draft }: Draft,
  rest: Pick<CardFace, 'ground' | 'foot' | 'portrait'>,
): CardFace {
  const words = { big: '', suffix: '', score: '', detail: '', rows: [], line: null, ...draft };
  const said = [
    ...words.kicker.split('\n'),
    [words.big + words.suffix, words.sentence.replaceAll('\n', ' '), words.score]
      .filter(Boolean)
      .join(' '),
    words.detail,
    ...(saidRows ?? words.rows.map(({ left, right }) => [left, right].filter(Boolean).join(', '))),
    rest.foot.left.join(', '),
    rest.foot.right,
  ];
  // A sentence that has its full stop gets no second one, and the dash between two names is not said.
  const alt = said.filter(Boolean).map((part) => part.replace(/\.$|\s–$/, ''));
  return { ...words, ...rest, alt: alt.join('. ') };
}
