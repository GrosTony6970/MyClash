import type { BoutSideSource } from '@myclash/types';

type Translate = (key: string, values?: Record<string, string | number>) => string;

function waitsFor(source: BoutSideSource, t: Translate): string {
  switch (source.kind) {
    case 'winner_of':
      return t('organizer.schedulePage.grid.winnerOf', { bout: source.ref });
    case 'loser_of':
      return t('organizer.schedulePage.grid.loserOf', { bout: source.ref });
    case 'seed':
      return t('organizer.schedulePage.grid.seed', { seed: source.ref });
  }
}

interface Sides {
  redFighterName: string | null;
  blueFighterName: string | null;
  redSource?: BoutSideSource | null;
  blueSource?: BoutSideSource | null;
}

/**
 * The bouts named where they are read, as `namedRows` does for the bars: a side of a bracket bout with
 * nobody on it says who it waits for ("Winner of R1P1"), in the reader's language, wherever its name is
 * drawn, exported or printed.
 */
export function namedSides<T extends Sides>(bouts: readonly T[], t: Translate): T[] {
  return bouts.map((bout) => ({
    ...bout,
    redFighterName: bout.redFighterName ?? (bout.redSource ? waitsFor(bout.redSource, t) : null),
    blueFighterName:
      bout.blueFighterName ?? (bout.blueSource ? waitsFor(bout.blueSource, t) : null),
  }));
}
