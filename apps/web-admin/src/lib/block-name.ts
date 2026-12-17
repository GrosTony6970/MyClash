import { blockName, type BlockNameKind } from '@myclash/types/programme-names';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** A programme row as the API sends it: its typed name or none, and what names it otherwise. */
export interface StoredBlockName {
  blockType: 'admin' | 'competition' | 'workshop' | 'break';
  label: string | null;
  nameKind?: BlockNameKind | null;
  competitionPhase?: 'pool' | 'swiss' | 'bracket' | 'finals' | null;
  competitionRound?: number;
  competitionRounds?: number;
  competitionName?: string | null;
}

/**
 * A block's name in the reader's language (S4, ruling 85): its typed name, else its bar kind, else
 * its Tournament and part. The one reader of `blockName` in this app.
 */
export function displayName(block: StoredBlockName, t: Translate): string {
  return blockName(
    {
      blockType: block.blockType,
      label: block.label,
      nameKind: block.nameKind ?? null,
      competitionPhase: block.competitionPhase ?? null,
      competitionRound: block.competitionRound ?? 1,
      competitionRounds: block.competitionRounds ?? 1,
    },
    block.competitionName ?? null,
    t,
  );
}

/**
 * Rows named where they are read: `label` becomes the display name every drawing reads, and the
 * stored name and kind are kept beside it for a write that must put the bar back as it was (Undo).
 */
export function namedRows<T extends StoredBlockName>(
  rows: readonly T[],
  t: Translate,
): Array<Omit<T, 'label'> & { label: string; storedLabel: string | null }> {
  return rows.map((row) => ({ ...row, label: displayName(row, t), storedLabel: row.label }));
}
