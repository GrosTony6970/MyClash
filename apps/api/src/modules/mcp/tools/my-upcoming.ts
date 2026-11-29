import type { McpCaller, McpToolDeps } from '../mcp-server';

/** How many items a call answers when the model names no `limit`. The bounds live in the schema. */
export const MY_UPCOMING_DEFAULT_LIMIT = 20;

export interface MyUpcomingAnswer {
  upcoming: {
    kind: 'fight' | 'referee';
    eventName: string;
    eventSlug: string;
    timezone: string | null;
    start: string;
    roundCode: string;
    tournamentName: string | null;
    poolName: string | null;
    liceName: string | null;
    opponentName: string | null;
    /** Her team, for a bout she fights as a member of one; null otherwise. */
    team: string | null;
    isRed: boolean | null;
    role: string | null;
  }[];
  /** An Event of theirs could not be read: its bouts and duties are missing (ruling 1143). */
  partial: boolean;
  /** Said only when `partial`: the sentence the personal space shows. */
  note?: string;
}

/** The personal space's "Next up" says the same, in the reader's language. */
export const MY_UPCOMING_PARTIAL_NOTE = 'Some Events could not be read.';

/**
 * The person's next bouts and referee duties, soonest first: what the personal space's "Next up"
 * shows. The event and match ids are dropped; a bout is named by its code.
 */
export async function myUpcoming(
  caller: McpCaller,
  deps: McpToolDeps,
  limit: number = MY_UPCOMING_DEFAULT_LIMIT,
): Promise<MyUpcomingAnswer> {
  const { items, partial } = await deps.meEvents.getUpcoming(
    { userId: caller.userId, staff: null },
    limit,
  );
  return {
    upcoming: items.map((item) => ({
      kind: item.kind,
      eventName: item.eventName,
      eventSlug: item.eventSlug,
      timezone: item.eventTimezone,
      start: item.scheduledAt,
      roundCode: item.roundCode,
      tournamentName: item.tournamentName,
      poolName: item.poolName,
      liceName: item.liceName,
      opponentName: item.opponentName,
      team: item.teamName,
      isRed: item.isRed,
      // The raw role: an UpcomingItem carries no skill name, so a custom one shows as its id.
      role: item.role,
    })),
    partial,
    ...(partial ? { note: MY_UPCOMING_PARTIAL_NOTE } : {}),
  };
}
