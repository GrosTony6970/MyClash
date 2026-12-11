import { sideKey } from '@myclash/types/side-key';
import type { MatchCompletionService } from '../phases/match-completion.service';
import { sidesOf } from './bout-sides';
import { completeMatch, stampResultingState, type BoutDeps } from './fighter-bouts';
import { forfeitEndReason } from './forfeit-end-reason';
import { namedSideOf, type NamedSide } from './named-side';
import { winnerColumns, type SideColumns } from './winner-columns';

/**
 * The side a forfeit names: a Registration (a Fighter) or a team (ADR-022, call 8). A team
 * forfeits one Match as a whole (call 1): it settles no status (a team's out status is the
 * organiser's hand alone, 1338), so none of the Fighter part runs for it, and it hands its bout on
 * to the completion owner itself (call 13).
 */

type Row = Record<string, unknown>;

export type ForfeitingSide = NamedSide;

/** The side a forfeit names, from its two fields (`namedSideOf`). */
export const forfeitingSideOf = (input: {
  forfeitingRegistrationId?: string;
  forfeitingTeamId?: string;
}): ForfeitingSide =>
  namedSideOf(
    { registrationId: input.forfeitingRegistrationId, teamId: input.forfeitingTeamId },
    'forfeit',
  );

/** The forfeiting and winning side of a record, each in the column of its kind (0282). */
export function forfeitSideColumns(match: Row, side: ForfeitingSide, winnerSideId: string | null) {
  return {
    forfeiting_registration_id: side.kind === 'registration' ? side.id : null,
    forfeiting_team_id: side.kind === 'team' ? side.id : null,
    ...winnerColumns(match as SideColumns, winnerSideId),
  };
}

/** A live record whose forfeiting side is a team. */
export const isTeamRecord = (record: Row | null): record is Row =>
  typeof record?.['forfeiting_team_id'] === 'string';

/**
 * What a team forfeit stores of the Fighter part (call 1): no inheritance, the team continues in
 * the Tournament, and no outcome on anybody.
 */
export const TEAM_FIGHTER_PART = {
  inheritance: { parentId: null, underOutStatus: false },
  canContinue: true,
  fighterOutcome: null,
} as const;

const BOUT_SIDE_COLUMNS =
  'id, status, red_registration_id, red_team_id, blue_registration_id, blue_team_id, winner_registration_id, winner_team_id, end_reason';

async function readBout(db: BoutDeps['db'], matchId: string): Promise<Row | null> {
  const { data, error } = await db
    .from('matches')
    .select(BOUT_SIDE_COLUMNS)
    .eq('id', matchId)
    .maybeSingle();
  if (error) throw new Error(`Match ${matchId} could not be read: ${error.message}`);
  return (data as Row | null) ?? null;
}

/** Complete a bout still in play from its record: the result the record stored, as it stored it. */
export async function completeFromRecord(deps: BoutDeps, bout: Row, record: Row): Promise<void> {
  const forfeitingSideId = sideKey(
    record['forfeiting_registration_id'] as string | null,
    record['forfeiting_team_id'] as string | null,
  );
  const redForfeits = forfeitingSideId === sidesOf(bout).red;
  const own = Number(record['forfeiting_score']);
  const other = Number(record['opponent_score']);
  await completeMatch(deps, bout['id'] as string, {
    winnerSideId: sideKey(
      record['winner_registration_id'] as string | null,
      record['winner_team_id'] as string | null,
    ),
    sides: bout as SideColumns,
    scores: { redScore: redForfeits ? own : other, blueScore: redForfeits ? other : own },
    endReason: forfeitEndReason(record['reason'] as string),
  });
}

/**
 * Whether a completed bout still holds the result of its live record: its winner and its end
 * reason. Not a bout that ended on the board under a record its send cut short: its repair, of
 * either side, writes nothing there.
 */
export const holdsResultOf = (bout: Row, record: Row): boolean =>
  bout['status'] === 'completed' &&
  bout['end_reason'] === forfeitEndReason(record['reason'] as string) &&
  winnerOfRow(bout) === winnerOfRow(record);

const winnerOfRow = (row: Row): string | null =>
  sideKey(row['winner_registration_id'] as string | null, row['winner_team_id'] as string | null);

/**
 * A record that kept no result: its send was cut short before the bout it ended was stamped on it
 * (`stampResultingState`, of a completed bout alone).
 */
export const keptNoResult = (record: Row): boolean =>
  Object.keys((record['resulting_match_state'] as Row | null) ?? {}).length === 0;

/**
 * What a repair reads of a record (`repairTeamForfeit`, `completeFromRecord`, the Fighter's
 * `repairFighterForfeit`): a caller that reads a record to hand it over selects these, and a column
 * a repair starts reading goes here.
 */
export const REPAIR_RECORD_COLUMNS =
  'id, match_id, tournament_id, reason, forfeiting_registration_id, forfeiting_team_id, winner_registration_id, winner_team_id, forfeiting_score, opponent_score, resulting_match_state, replaced_at';

/**
 * The one team repair: whatever a send cut short left of a live team record, done now, then the
 * bout handed on. A bout still in play is completed from the record (the insert stood, the
 * completion failed); a completed bout whose record kept no result is stamped (only a completed
 * bout is ever stamped); then the completion owner takes the bout, which is safe twice. A voided
 * bout is left alone, and so is a completed one that does not hold the record's result, as a
 * Fighter's is (`isRepairable`). The forfeit door's retries call it, and so does the card door's
 * resend.
 * True when it wrote something, the hand-on's own writes included (ruling 1214).
 */
export async function repairTeamForfeit(
  deps: BoutDeps,
  completion: Pick<MatchCompletionService, 'onMatchCompleted'>,
  record: Row,
): Promise<boolean> {
  const matchId = record['match_id'] as string;
  const bout = await readBout(deps.db, matchId);
  if (!bout || bout['status'] === 'voided') return false;
  const inPlay = bout['status'] !== 'completed';
  if (!inPlay && !holdsResultOf(bout, record)) return false;
  if (inPlay) await completeFromRecord(deps, bout, record);
  const stamped =
    keptNoResult(record) && (await stampResultingState(deps.db, record['id'] as string, matchId));
  const handedOn = await completion.onMatchCompleted(matchId);
  return inPlay || stamped || handedOn;
}
