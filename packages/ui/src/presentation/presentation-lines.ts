/**
 * The numbers of a side, as the hall reads them: the four of a Fighter (ruling 1826), and the bouts won
 * alone for a team, whose answer has no other (ruling 1838). A number that does not exist
 * gives no line and no dash: beside a name, a dash reads as a fault of the Fighter (ruling 1833).
 */
import type { PresentedFighter } from '@myclash/types/presentation';

export type NumberKey = 'boutsWon' | 'hemaRank' | 'medals' | 'winRate';
type Numbers = Pick<PresentedFighter, NumberKey>;

export interface SoloNumber {
  key: NumberKey;
  value: string;
}

export interface ComparisonLine {
  key: NumberKey;
  red: string;
  blue: string;
}

/** Those that exist, in the order of the screen. */
export function soloNumbersOf({ boutsWon, hemaRank, medals, winRate }: Numbers): SoloNumber[] {
  const numbers: SoloNumber[] = [];
  if (boutsWon) numbers.push({ key: 'boutsWon', value: `${boutsWon.won} / ${boutsWon.fought}` });
  if (hemaRank !== undefined) numbers.push({ key: 'hemaRank', value: `#${hemaRank}` });
  if (medals !== undefined) numbers.push({ key: 'medals', value: String(medals) });
  if (winRate !== undefined) numbers.push({ key: 'winRate', value: `${winRate}%` });
  return numbers;
}

/** The numbers face to face: a line needs a value on both sides. */
export function comparisonLinesOf(red: Numbers, blue: Numbers): ComparisonLine[] {
  const facing = new Map(soloNumbersOf(blue).map(({ key, value }) => [key, value]));
  return soloNumbersOf(red).flatMap(({ key, value }) => {
    const other = facing.get(key);
    return other === undefined ? [] : [{ key, red: value, blue: other }];
  });
}
