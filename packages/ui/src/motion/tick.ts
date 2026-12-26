/** Does a number tick, and which way? Pure: `useTick` keeps the memory and the timer. */

export type TickDirection = 'up' | 'down';

export interface TickInput {
  /** What is counted: the bout, and the duel in a duel bout. Another identity never ticks. */
  identity: string;
  value: number | null;
  /** The surface's first read has landed. */
  armed: boolean;
}

export interface TickMemory extends TickInput {
  /** One more for each tick. */
  beat: number;
  direction: TickDirection | null;
  /** The number before the tick. */
  from: number | null;
}

export function startTick({ identity, value, armed }: TickInput): TickMemory {
  return { identity, value, armed, beat: 0, direction: null, from: null };
}

/** The memory after this paint: the same object when nothing changed. */
export function advanceTick(memory: TickMemory, input: TickInput): TickMemory {
  const { identity, value, armed } = input;
  const sameThing = identity === memory.identity;
  // NaN is not `===` itself, and a new object at each render would loop.
  const sameNumber = value === memory.value || Object.is(value, memory.value);
  if (sameThing && sameNumber && armed === memory.armed) return memory;

  const still = { ...startTick(input), beat: memory.beat };
  // Armed at the paint before too: the first landed read is drawn still (call O).
  if (!sameThing || !armed || !memory.armed) return still;
  if (value === null || memory.value === null) return still;
  // A number that falls to 0 restarts: a new round, or a new duel's 0 that comes after its number
  // (ruling 1819). The undo of a side's only points is drawn still too.
  if (value === 0 && memory.value > 0) return still;
  return {
    ...still,
    beat: memory.beat + 1,
    direction: value > memory.value ? 'up' : 'down',
    from: memory.value,
  };
}

/** The tick of this beat is over. A newer beat has its own timer, so it is left alone. */
export function settleTick(memory: TickMemory, beat: number): TickMemory {
  if (memory.beat !== beat || memory.direction === null) return memory;
  return { ...memory, direction: null, from: null };
}
