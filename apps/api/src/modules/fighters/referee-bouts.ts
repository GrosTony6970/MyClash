import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveMatchWinner } from '@myclash/types/match-winner';
import { sideKey } from '@myclash/types/side-key';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { sideName, TEAM_SIDE_EMBEDS } from '../matches/bout-side-labels';
import { idOf } from '../matches/bout-sides';
import { LIST_BOARD_COLUMNS } from '../matches/list-board';
import { sideLabel, type TeamEmbed } from '../matches/side-label';

type Row = Record<string, unknown>;

/**
 * Each side (a Registration or a team, 0282), its score, the recorded winner of either kind and
 * the bout's status, and the bout's board columns (slice 6, B10d; call 37): its round wins, its
 * label, its own copy and its phase, for `listBoardOf`.
 */
export const REFEREE_BOUT_COLUMNS =
  'id, status, red_registration_id, blue_registration_id, red_team_id, blue_team_id, ' +
  'red_score, blue_score, winner_registration_id, winner_team_id, ' +
  `${TEAM_SIDE_EMBEDS}, ${LIST_BOARD_COLUMNS}, phases(type)`;

/**
 * The bouts of a referee's own history. It spans every Event she worked, so the ids are cut into
 * pieces (`readEveryRowInChunks`), each read page after page by id. A refused page is a fault
 * (`databaseFailed`): read as "no bout", every line of her history showed unknown sides.
 */
export function readRefereeBouts(db: SupabaseClient, matchIds: string[]): Promise<Row[]> {
  return readEveryRowOfListOrFault<Row>('the read of matches', matchIds, (piece) =>
    db.from('matches').select(REFEREE_BOUT_COLUMNS).in('id', piece),
  );
}

/**
 * Each side's name and the winning side of one history bout. A team side is named by its team
 * (`sideLabel`); a Registration by `names`, read apart. The winner is the stored one, of either
 * kind (`resolveMatchWinner`), never the higher score: a forfeit is won on the lower one.
 */
export function refereeBoutSides(
  row: Row,
  names: ReadonlyMap<string, string>,
): { redName: string | null; blueName: string | null; winner: 'red' | 'blue' | null } {
  const nameOf = (team: unknown, registration: unknown): string | null => {
    if (team) return sideName(sideLabel(null, team as TeamEmbed));
    const id = idOf(registration);
    return id ? (names.get(id) ?? null) : null;
  };
  return {
    redName: nameOf(row['red_team'], row['red_registration_id']),
    blueName: nameOf(row['blue_team'], row['blue_registration_id']),
    winner: resolveMatchWinner({
      status: String(row['status'] ?? ''),
      winnerSideId: sideKey(idOf(row['winner_registration_id']), idOf(row['winner_team_id'])),
      redSideId: sideKey(idOf(row['red_registration_id']), idOf(row['red_team_id'])),
      blueSideId: sideKey(idOf(row['blue_registration_id']), idOf(row['blue_team_id'])),
    }),
  };
}
