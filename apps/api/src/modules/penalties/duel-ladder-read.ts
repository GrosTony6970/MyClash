import { seriesPlan } from '@myclash/rules';
import { duelPairOf, fighterKeyOf } from '@myclash/types/duels';
import type { OnPisteRow, SlotStamp } from '@myclash/types/lineups';
import { databaseFailed } from '../../common/database-failed';
import { asRow } from '../matches/bout-rules';
import type { EntryStamp } from '../matches/slot-stamps';
import { matchFormatContext } from '../matches/time-limit-result';
import type { SupabaseService } from '../supabase/supabase.service';
import type { CardSide } from './card-side';

/**
 * A team's card on a series of duels counts for its Fighter (ruling 1244; slice 6 plan, call 17):
 * the card door reads who fights each duel here, and keys each card by its stamp and its duel.
 */

type Client = SupabaseService['service'];
type Row = Record<string, unknown>;

/** Each side's seats (`teams.size`), from the `red_team`/`blue_team` embeds; null for no team. */
export function seatsOf(match: Row): { red: number | null; blue: number | null } {
  const size = (team: unknown) => (asRow(team)?.['size'] as number | undefined) ?? null;
  return { red: size(match['red_team']), blue: size(match['blue_team']) };
}

/** The live line-up rows of a bout, each with its duel. The key reads the row and number only. */
export async function duelLineupsOf(db: Client, matchId: string): Promise<OnPisteRow[]> {
  const { data, error } = await db
    .from('match_lineups')
    .select('team_id, turn, position, team_slot_id, occurred_at, voided, duel')
    .eq('match_id', matchId)
    .eq('voided', false);
  if (error) throw databaseFailed('the read of match_lineups', error);
  return ((data ?? []) as Row[]).map((row) => ({
    teamId: row['team_id'] as string,
    turn: row['turn'] as number,
    position: row['position'] as number,
    teamSlotId: (row['team_slot_id'] as string | null) ?? null,
    occurredAt: row['occurred_at'] as string,
    voided: Boolean(row['voided']),
    duel: (row['duel'] as number | null) ?? null,
    name: null,
    removed: false,
  }));
}

/**
 * A bout as the card door reads it: whether it plays duels, its regular duels (`rounds`, its
 * phase's count; past them, the extra duel), its red team, each side's seats.
 */
export interface DuelCardBout {
  id: string;
  duels: boolean;
  rounds: number;
  redTeamId: string | null;
  sizes: { red: number | null; blue: number | null };
}

/**
 * Of a bout read with its copy's format (`BOUT_CARD_RULES`), its phase (`phases(type)`), its
 * `match_number_label` and each side's seats: what the card door reads of its series.
 */
export function duelCardSeriesOf(match: Row): Pick<DuelCardBout, 'duels' | 'rounds' | 'sizes'> {
  const { matchFormat, phaseType, matchNumberLabel } = matchFormatContext(match);
  const plan = seriesPlan({ phaseType, matchNumberLabel }, matchFormat);
  return { duels: plan.duels, rounds: plan.rounds, sizes: seatsOf(match) };
}

/** The key of a card of one team, by its stored stamp and its duel (its round). */
export type CardKeyOf = (stamp: EntryStamp, duel: number) => string;

/**
 * How the cards of each of `sides` are keyed, in order: on a duel bout and a team side, by
 * `fighterKeyOf` over the bout's line-ups, read once for all the sides. Null otherwise, and
 * nothing is read: a team counts as one (ruling 976), a Fighter is its own side.
 */
export async function cardKeysOf(
  db: Client,
  bout: DuelCardBout,
  sides: readonly CardSide[],
): Promise<(CardKeyOf | null)[]> {
  const keyed = sides.map((side) => ({
    side,
    size: bout.duels && side.kind === 'team' ? seatsOfSide(bout, side) : null,
  }));
  if (keyed.every(({ size }) => size === null)) return keyed.map(() => null);
  const rows = await duelLineupsOf(db, bout.id);
  return keyed.map(({ side, size }) =>
    size === null
      ? null
      : (stamp, duel) =>
          fighterKeyOf(slotStampOf(stamp), duelPairOf(rows, side.id, duel), duel, {
            size,
            rounds: bout.rounds,
          }),
  );
}

/** A team side's seats. `teams.size` is never null: a team side with none was read without them. */
function seatsOfSide(bout: DuelCardBout, side: CardSide): number {
  const size = side.id === bout.redTeamId ? bout.sizes.red : bout.sizes.blue;
  if (size === null) throw new Error(`Bout ${bout.id}: the seats of team ${side.id} were not read`);
  return size;
}

/** The stamp a saved card holds (0297's columns). */
export const stampOfCard = (card: Row): EntryStamp => ({
  team_slot_id: (card['team_slot_id'] as string | null) ?? null,
  position: (card['position'] as number | null) ?? null,
});

/** A stored stamp names a number whenever it names a row (0297's check). */
const slotStampOf = (stamp: EntryStamp): SlotStamp | null =>
  stamp.position === null ? null : { teamSlotId: stamp.team_slot_id, position: stamp.position };
