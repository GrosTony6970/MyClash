export type Translate = (key: string, values?: Record<string, string | number>) => string;

/** "1 bout" or "3 bouts": `t()` has no plurals, so each count has a key for one and one for more. */
export function countWords(t: Translate, n: number, oneKey: string, manyKey: string): string {
  return n === 1 ? t(oneKey) : t(manyKey, { n });
}
