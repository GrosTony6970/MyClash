/**
 * A programme block's name, given at display in the reader's language (S4, ruling 85). Suggest
 * stores no name: a bar keeps its kind (`nameKind`), a competition block its Tournament, phase and
 * round, and each reader names it here. A name the organiser typed (`label`) is shown as typed.
 *
 * Client-safe (no server import): the organiser's app, the public site and the API's English
 * messages read it alike. The keys are written whole, in one switch, so the i18n sweep sees each.
 */

/** What a bar with no typed name is: Suggest's four kinds of admin and break bars. */
export const BLOCK_NAME_KINDS = Object.freeze([
  'registration',
  'referee_meeting',
  'lunch',
  'break',
] as const);
export type BlockNameKind = (typeof BLOCK_NAME_KINDS)[number];

/** The fields a block's name is made from. */
export interface NamedBlock {
  blockType: 'admin' | 'competition' | 'workshop' | 'break';
  label: string | null;
  nameKind?: BlockNameKind | null;
  competitionPhase?: 'pool' | 'swiss' | 'bracket' | 'finals' | null;
  /** 1 when absent. */
  competitionRound?: number;
  /** Its Tournament's pool rounds, from the format: round 1 of two or three says its round. */
  competitionRounds?: number;
}

/**
 * A block with no typed name is named at display only if this holds: a competition block names
 * its part, a bar its kind. The database holds the same rule (0323, `event_programme_blocks_named`);
 * the API refuses the rest before the write, and the planner keeps their name typed.
 */
export function namesItself(block: Pick<NamedBlock, 'blockType' | 'nameKind'>): boolean {
  return block.blockType === 'competition' || Boolean(block.nameKind);
}

/** A typed name, or the key and values of the words that name the block. */
export type BlockNameWords =
  { text: string } | { key: string; params: Record<string, string | number> };

function kindKey(kind: BlockNameKind): string {
  switch (kind) {
    case 'registration':
      return 'common.programme.blockNames.registration';
    case 'referee_meeting':
      return 'common.programme.blockNames.refereeMeeting';
    case 'lunch':
      return 'common.programme.blockNames.lunch';
    case 'break':
      return 'common.programme.blockNames.break';
  }
}

/** A competition block's words: with its Tournament, or its phase alone when the name is gone. */
function competitionWords(block: NamedBlock, tournament: string | null): BlockNameWords {
  const round = block.competitionRound ?? 1;
  if (tournament === null) {
    switch (block.competitionPhase) {
      case 'swiss':
        return { key: 'common.programme.blockNames.swissAlone', params: {} };
      case 'bracket':
        return { key: 'common.programme.blockNames.bracketAlone', params: {} };
      case 'finals':
        return { key: 'common.programme.blockNames.finalsAlone', params: {} };
      default:
        return { key: 'common.programme.blockNames.poolsAlone', params: {} };
    }
  }
  switch (block.competitionPhase) {
    case 'swiss':
      return { key: 'common.programme.blockNames.swiss', params: { tournament } };
    case 'bracket':
      return { key: 'common.programme.blockNames.bracket', params: { tournament } };
    case 'finals':
      return { key: 'common.programme.blockNames.finals', params: { tournament } };
    default:
      // A round is named when there is more than one: round 1 of two says "round 1".
      return round > 1 || (block.competitionRounds ?? 1) > 1
        ? { key: 'common.programme.blockNames.poolsRound', params: { tournament, round } }
        : { key: 'common.programme.blockNames.pools', params: { tournament } };
  }
}

/**
 * The words that name `block`: its typed name, else its bar kind, else its competition part with
 * its Tournament's name (or its phase alone, when the Tournament was deleted).
 */
export function blockNameWords(block: NamedBlock, tournamentName: string | null): BlockNameWords {
  if (block.label !== null && block.label.trim() !== '') return { text: block.label };
  if (block.nameKind) return { key: kindKey(block.nameKind), params: {} };
  if (block.blockType === 'competition') return competitionWords(block, tournamentName);
  return { text: '' };
}

/** The name, said by `t` (the reader's translator). */
export function blockName(
  block: NamedBlock,
  tournamentName: string | null,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  const words = blockNameWords(block, tournamentName);
  return 'text' in words ? words.text : t(words.key, words.params);
}
