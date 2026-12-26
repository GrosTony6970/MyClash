'use client';

import { useCallback, useState, type SetStateAction } from 'react';
import type { ProgrammeBlock } from '@myclash/types';
import { keepEdits } from './keep-edits';

interface Draft {
  /** The bars as the server last gave them: what a save is compared with (ruling 1859). */
  seen: ProgrammeBlock[];
  /** The bars on screen, with the edits not saved yet. */
  blocks: ProgrammeBlock[];
}

/** The planner's bars: what the server gave, and what the organiser made of them since. */
export function useProgrammeDraft() {
  const [draft, setDraft] = useState<Draft>({ seen: [], blocks: [] });

  const setBlocks = useCallback(
    (next: SetStateAction<ProgrammeBlock[]>) =>
      setDraft((d) => ({ ...d, blocks: typeof next === 'function' ? next(d.blocks) : next })),
    [],
  );
  /** The server's list as it is, after a save: no edit is left. */
  const adopt = useCallback((blocks: ProgrammeBlock[]) => setDraft({ seen: blocks, blocks }), []);
  /** The server's list read again, after a change on the board: the edits not saved stay. */
  const reread = useCallback(
    (fresh: ProgrammeBlock[]) =>
      setDraft((d) => ({ seen: fresh, blocks: keepEdits(d.seen, d.blocks, fresh) })),
    [],
  );
  return { ...draft, setBlocks, adopt, reread };
}
