import type { ProgrammeBlock } from '@myclash/types';

/**
 * A bar as `PUT /events/:id/programme` takes it: the server-only fields (`eventId`,
 * `generatedAt`) dropped, the API's DTO refusing any other key. A Pools bar keeps its pool round
 * (0314): left out, the server keeps the stored one, so a page of before the rounds moves nothing.
 */
export function savedBlockOf(b: ProgrammeBlock) {
  return {
    id: b.id,
    dayIndex: b.dayIndex,
    sortOrder: b.sortOrder,
    blockType: b.blockType,
    label: b.label,
    nameKind: b.nameKind,
    competitionId: b.competitionId,
    competitionPhase: b.competitionPhase,
    competitionRound: b.competitionRound,
    workshopId: b.workshopId,
    liceCount: b.liceCount,
    startTime: b.startTime,
    endTime: b.endTime,
    colorHex: b.colorHex ?? null,
  };
}
