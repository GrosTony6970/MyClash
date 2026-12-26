import { CATCH_UP_LIMIT } from './lengths';

/** The list, plus the items that have just left it. Pure: `useLinger` keeps the memory. */

export interface Lingering<T> {
  item: T;
  leaving: boolean;
}

export interface LingerMemory<T> {
  armed: boolean;
  shown: readonly Lingering<T>[];
  /** One more each time somebody starts to leave. */
  beat: number;
}

interface LingerInput<T> {
  items: readonly T[];
  idOf: (item: T) => string;
  /** The surface's first read has landed. */
  armed: boolean;
}

/** Each item once: an id that a list names twice keeps its first place and content. */
function present<T>({ items, idOf }: LingerInput<T>): Map<string, Lingering<T>> {
  const byId = new Map<string, Lingering<T>>();
  for (const item of items) {
    const id = idOf(item);
    if (!byId.has(id)) byId.set(id, { item, leaving: false });
  }
  return byId;
}

/** The items that left and stay for the exit, with the content they were last shown with. */
function lingerers<T>(
  memory: LingerMemory<T>,
  here: ReadonlyMap<string, unknown>,
  input: LingerInput<T>,
) {
  const known = new Set(memory.shown.map(({ item }) => input.idOf(item)));
  // A new card takes the place of one that goes, or of one that is leaving. Both on the screen at once
  // would make the list a card longer for the exit alone (ruling 1820).
  const arrived = [...here.keys()].some((id) => !known.has(id));
  // Armed at the paint before too: the first landed read is drawn still (call O).
  if (!input.armed || !memory.armed || arrived)
    return { staying: new Set<Lingering<T>>(), started: false };
  const gone = memory.shown.filter(({ item }) => !here.has(input.idOf(item)));
  const newlyGone = gone.filter(({ leaving }) => !leaving);
  const started = newlyGone.length > 0 && newlyGone.length <= CATCH_UP_LIMIT;
  return { staying: new Set(started ? gone : gone.filter(({ leaving }) => leaving)), started };
}

/** The items here, each followed by those that leave from the places right after it. */
function merge<T>(
  memory: LingerMemory<T>,
  here: ReadonlyMap<string, Lingering<T>>,
  staying: ReadonlySet<Lingering<T>>,
  idOf: (item: T) => string,
): Lingering<T>[] {
  const first: Lingering<T>[] = [];
  const after = new Map<string, Lingering<T>[]>();
  let place = first;
  for (const entry of memory.shown) {
    const id = idOf(entry.item);
    if (here.has(id)) {
      place = [];
      after.set(id, place);
    } else if (staying.has(entry)) {
      place.push({ item: entry.item, leaving: true });
    }
  }
  return [...first, ...[...here].flatMap(([id, entry]) => [entry, ...(after.get(id) ?? [])])];
}

const sameShown = <T>(one: readonly Lingering<T>[], other: readonly Lingering<T>[]) =>
  one.length === other.length &&
  one.every((entry, at) => {
    const twin = other[at];
    return twin !== undefined && twin.item === entry.item && twin.leaving === entry.leaving;
  });

/** The memory after this paint: the same object when nothing changed. */
export function advanceLinger<T>(
  memory: LingerMemory<T> | null,
  input: LingerInput<T>,
): LingerMemory<T> {
  const { armed, idOf } = input;
  const here = present(input);
  if (memory === null) return { armed, shown: [...here.values()], beat: 0 };

  const { staying, started } = lingerers(memory, here, input);
  const shown = merge(memory, here, staying, idOf);
  if (armed === memory.armed && sameShown(shown, memory.shown)) return memory;
  return { armed, shown, beat: started ? memory.beat + 1 : memory.beat };
}

/** The exit of this beat is over. A newer beat has its own timer, so it is left alone. */
export function dropLeaving<T>(memory: LingerMemory<T>, beat: number): LingerMemory<T> {
  if (memory.beat !== beat || !memory.shown.some(({ leaving }) => leaving)) return memory;
  return { ...memory, shown: memory.shown.filter(({ leaving }) => !leaving) };
}
