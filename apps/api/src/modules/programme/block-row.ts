import { t as english } from '@myclash/i18n';
import type { BarName, BlockType, ProgrammeBlock, ProgrammePhase } from '@myclash/types';
import { blockName, type BlockNameKind } from '@myclash/types/programme-names';
import { formatOrDamaged } from '@myclash/types/tournament-format';

/**
 * What every read of a block row selects: the row, and its Tournament's name and format (S4; the
 * format for its pool round count). Every read whose row becomes a `ProgrammeBlock` asks this
 * string, so a block moved, resized, created, renamed, saved or generated comes back as whole as one
 * listed: a field read by one select alone "blinks" off after a move.
 */
export const BLOCK_ROW_SELECT = '*, tournaments(name, format_json)';

/**
 * Normalise the `HH:MM:SS[.sss]` strings PostgREST returns for `TIME` columns down to the `HH:MM`
 * form the DTO regex (and the `<input type="time">`) expects. Pass-through for already-trimmed
 * values; defensive against null / undefined inputs.
 */
export function trimSeconds(raw: string | null | undefined): string {
  if (!raw) return '';
  return /^\d{2}:\d{2}:/.test(raw) ? raw.slice(0, 5) : raw;
}

/** The row's `tournaments(name, format_json)` embed; null when it has none. */
function tournamentOf(raw: Record<string, unknown>) {
  const embed = raw['tournaments'];
  return (Array.isArray(embed) ? embed[0] : embed) as
    { name?: string; format_json?: unknown } | null | undefined;
}

/**
 * A stored format's pool rounds, as a block names its round: 1 for a damaged format. The one count:
 * Suggest's bars and the blocks read back name a round alike.
 */
export function poolRoundCountOf(formatJson: unknown): number {
  const format = formatOrDamaged(formatJson ?? null);
  return format === 'damaged' ? 1 : format.poolRounds;
}

/** The pool rounds of the block's Tournament: 1 with no Tournament. */
function poolRoundsOf(raw: Record<string, unknown>): number {
  const tournament = tournamentOf(raw);
  return tournament ? poolRoundCountOf(tournament.format_json) : 1;
}

/**
 * A block row as the API answers it: THE one mapper (S4; the programme and the live page each had
 * a copy, one keeping the seconds). `estimated` is the caller's: whether the block's part is drawn
 * (`estimated-parts.ts`), read once per call.
 */
export function blockOfRow(raw: Record<string, unknown>, estimated: boolean): ProgrammeBlock {
  return {
    id: raw['id'] as string,
    eventId: raw['event_id'] as string,
    dayIndex: raw['day_index'] as number,
    sortOrder: raw['sort_order'] as number,
    blockType: raw['block_type'] as BlockType,
    label: (raw['label'] as string | null) ?? null,
    nameKind: (raw['name_kind'] as BlockNameKind | null) ?? null,
    competitionId: (raw['competition_id'] as string | null) ?? null,
    competitionName: tournamentOf(raw)?.name ?? null,
    competitionPhase: (raw['competition_phase'] as ProgrammePhase | null) ?? null,
    competitionRound: (raw['competition_round'] as number | null) ?? 1,
    competitionRounds: poolRoundsOf(raw),
    workshopId: (raw['workshop_id'] as string | null) ?? null,
    liceCount: raw['lice_count'] as number,
    startTime: trimSeconds(raw['start_time'] as string),
    endTime: trimSeconds(raw['end_time'] as string),
    colorHex: (raw['color_hex'] as string | null) ?? null,
    generatedAt: (raw['generated_at'] as string | null) ?? null,
    estimated,
  };
}

/**
 * A block's name in English, for the API's own messages (a refusal, a diagnostic): the name its
 * reader's app would give it (ruling 85), said by the English translator. The screens name it in
 * the reader's language themselves.
 */
export function englishName(
  block: Pick<
    ProgrammeBlock,
    | 'blockType'
    | 'label'
    | 'nameKind'
    | 'competitionPhase'
    | 'competitionRound'
    | 'competitionRounds'
    | 'competitionName'
  >,
): string {
  return blockName(block, block.competitionName, english);
}

/** What names a bar, and nothing more: for an answer whose screen words it. */
export const barNameOf = (block: BarName): BarName => ({
  blockType: block.blockType,
  label: block.label,
  nameKind: block.nameKind,
  competitionName: block.competitionName,
  competitionPhase: block.competitionPhase,
  competitionRound: block.competitionRound,
  competitionRounds: block.competitionRounds,
});
