/**
 * A run on the deployed stack is dear: it builds an Event and needs the operator's yes. So a picture that
 * fails is written down and the run goes on; the spec fails at its end, with the whole list. What BUILDS
 * the Event stays hard: with no pools, every later picture would be wrong.
 */
export const missed: string[] = [];

export async function soft(what: string, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (fault) {
    const why = (fault instanceof Error ? fault.message : String(fault)).split('\n', 1)[0]!;
    missed.push(`${what}: ${why}`);
    console.error(`[guide] missed ${what}: ${why}`);
  }
}
