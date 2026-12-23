import { LATE_AFTER_DAYS, WAITING_LISTS, type WaitingListId } from '../admin/waiting-work.service';
import { isoTime, whole } from './mask';

interface AgentWaitingListDto {
  id: WaitingListId;
  /** Null: not read. */
  count: number | null;
  oldest: string | null;
  late: number | null;
}

/** What waits for a decision (ops dashboard slice 7): numbers and dates, never a name or an id. */
export interface AgentWaitingDto {
  generatedAt: string;
  /** `late` counts who waited this many full days or more (operator ruling 1616). */
  lateAfterDays: number;
  /** Always the ten lists, in one order. */
  lists: AgentWaitingListDto[];
}

/** Copied field by field; a list that is missing, or whose number is not one, is null: not read. */
export function maskWaiting(
  lists: ReadonlyArray<{ id: string; count: unknown; oldest: unknown; late: unknown }>,
  now: Date,
): AgentWaitingDto {
  return {
    generatedAt: now.toISOString(),
    lateAfterDays: LATE_AFTER_DAYS,
    lists: WAITING_LISTS.map((id) => {
      const list = lists.find((one) => one.id === id);
      const count = whole(list?.count);
      if (count === null) return { id, count, oldest: null, late: null };
      return { id, count, oldest: isoTime(list?.oldest), late: whole(list?.late) };
    }),
  };
}
