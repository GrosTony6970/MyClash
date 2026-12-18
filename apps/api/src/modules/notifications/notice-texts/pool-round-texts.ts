/**
 * The wording of the message at the draw of a pool round (S2 part 2, Task 14; spec "The message at
 * the draw"). The other notices, and the two languages side by side, are `notice-texts.ts`'s.
 */
import type { PoolTier } from '@myclash/types/tournament-format';
import { bilingual, inEachLanguage, type NoticeEmailText, type PerLanguage } from './notice-texts';

/** A Fighter's seat in a drawn round, as the message says it. */
export interface SeatLine {
  pool: string;
  /** Its Pool's level in a round with levels (S2 part 3): "Pool 5 (Upper)". */
  tier: PoolTier | null;
  /** The piste of her first bout, null when it has none. */
  piste: string | null;
  /** Her first bout's start on the Event's clock (`sessionWhen`), null when it has no time. */
  when: PerLanguage | null;
}

/** The title and the email subject: the Tournament and the round drawn. */
export function poolRound(tournament: string, round: number): Omit<NoticeEmailText, 'body'> {
  return {
    title: bilingual('notices.poolRound.title', { tournament, round }),
    emailSubject: bilingual('notices.poolRound.subject', { tournament, round }),
  };
}

const POOL_IN_TIER = {
  upper: 'notices.poolRound.poolUpper',
  lower: 'notices.poolRound.poolLower',
} as const;

/** The four seat sentences, a Fighter's and a team member's (ruling 1434), each a whole key. */
const GO_ON = {
  fighter: {
    onWhen: 'notices.poolRound.goOnOnWhen',
    on: 'notices.poolRound.goOnOn',
    when: 'notices.poolRound.goOnWhen',
    bare: 'notices.poolRound.goOn',
  },
  team: {
    onWhen: 'notices.poolRound.teamGoOnOnWhen',
    on: 'notices.poolRound.teamGoOnOn',
    when: 'notices.poolRound.teamGoOnWhen',
    bare: 'notices.poolRound.teamGoOn',
  },
} as const;

/**
 * "You go on to pool round 2: Pool 5, Piste 1, Sat 19 Dec, 13:30", with what is known. `team`: the
 * team's name, to each member of a team ("Your team Lyon goes on…").
 */
export function goOnTo(round: number, seat: SeatLine, team: string | null = null): string {
  const pool = seat.tier ? inEachLanguage(POOL_IN_TIER[seat.tier], { pool: seat.pool }) : seat.pool;
  const keys = team === null ? GO_ON.fighter : GO_ON.team;
  const values = { round, pool, ...(team === null ? {} : { team }) };
  if (seat.piste && seat.when) {
    return bilingual(keys.onWhen, { ...values, piste: seat.piste, when: seat.when });
  }
  if (seat.piste) return bilingual(keys.on, { ...values, piste: seat.piste });
  if (seat.when) return bilingual(keys.when, { ...values, when: seat.when });
  return bilingual(keys.bare, values);
}

/** "Pool round 1 is over: you are 9 of 24", to one who did not go on; `team`: to its members. */
export const roundOver = (
  before: number,
  place: number,
  count: number,
  team: string | null = null,
): string =>
  team === null
    ? bilingual('notices.poolRound.over', { before, place, count })
    : bilingual('notices.poolRound.teamOver', { before, place, count, team });
