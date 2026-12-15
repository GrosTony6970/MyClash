/** Two Fighters as one key, whatever their order: a pair that met is kept apart by it. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}
