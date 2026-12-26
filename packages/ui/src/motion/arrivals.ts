import { CATCH_UP_LIMIT } from './lengths';

/** Which ids of a list are new since the last paint? Pure: `useArrivals` keeps the memory. */

export interface ArrivalInput {
  /** Whose list this is: another identity is another list, and nothing in it enters. */
  identity: string;
  ids: readonly string[];
  /** The surface's first read has landed. */
  armed: boolean;
}

export interface ArrivalMemory {
  identity: string;
  armed: boolean;
  /** The ids of the last paint. */
  known: ReadonlySet<string>;
  /** The ids that are entering. */
  fresh: ReadonlySet<string>;
  /** One more each time an id starts to enter. */
  beat: number;
}

const NONE: ReadonlySet<string> = new Set();

const sameIds = (one: ReadonlySet<string>, other: ReadonlySet<string>) =>
  one.size === other.size && [...one].every((id) => other.has(id));

export function startArrivals({ identity, ids, armed }: ArrivalInput): ArrivalMemory {
  return { identity, armed, known: new Set(ids), fresh: NONE, beat: 0 };
}

/** The memory after this paint: the same object when nothing changed, whatever the order. */
export function advanceArrivals(memory: ArrivalMemory, input: ArrivalInput): ArrivalMemory {
  const { identity, armed } = input;
  const known = new Set(input.ids);
  const sameList = identity === memory.identity;
  if (sameList && armed === memory.armed && sameIds(known, memory.known)) return memory;

  const still = { identity, armed, known, fresh: NONE, beat: memory.beat };
  // Armed at the paint before too: the first landed read is drawn still (call O).
  if (!sameList || !armed || !memory.armed) return still;

  // A row that is still entering finishes, whatever arrives after it.
  const entering = [...memory.fresh].filter((id) => known.has(id));
  const arrived = [...known].filter((id) => !memory.known.has(id));
  if (arrived.length === 0 || arrived.length > CATCH_UP_LIMIT) {
    return { ...still, fresh: new Set(entering) };
  }
  return { ...still, fresh: new Set([...entering, ...arrived]), beat: memory.beat + 1 };
}

/** The entrance of this beat is over. A newer beat has its own timer, so it is left alone. */
export function settleArrivals(memory: ArrivalMemory, beat: number): ArrivalMemory {
  if (memory.beat !== beat || memory.fresh.size === 0) return memory;
  return { ...memory, fresh: NONE };
}
