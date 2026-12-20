/**
 * pool-round-ties.ts — the ties of a draw, answered by name (slice S7; rulings 1062.5, M1, M7). Two
 * Fighters are level for the last place of round 2, and no result says which one goes on. Claude never
 * picks: the refusal names everybody level, the places, the level and the Pool, and says to ask the
 * person. Their answer comes back as `goesOn`, for the only or the Upper level, and `goesOnLower`.
 *
 * The owner reads a cut part by part and stops at the first part with a tie that has no pick
 * (`stepField`), as the Pools page does (`useTiePicks.ts`): the picks are one list per part, at the tie's
 * own `part`, an empty one before it. So the owner is asked again after each part answered, and every tie
 * of a part is said in one refusal.
 *
 * A name is matched whole (`sameNameKey`; a team's by `fold`), never as a part of another. A name in no
 * tie refuses: "Jean goes on" is never left out in silence. Two of one name in a tie need their club;
 * two that no club tells apart, or a name that cannot be shown, are picked in MyClash. No I/O but `ask`.
 */
import { ConflictException } from '@nestjs/common';
import type { PoolTier } from '@myclash/types/tournament-format';
import { fold } from '../../../common/fold';
import { sameNameKey } from '../../identity/same-name';
import { clubNameKey } from '../../persons/club-by-name';
import { personWords, shownName, type AskedPerson } from '../../persons/person-by-name';
import type { TieWords } from '../../phases/pool-rounds/round-cut';
import type { McpRefusal } from './mcp-answer';

/** Who the person says goes on, by level. */
export interface GoesOn {
  goesOn?: readonly AskedPerson[];
  goesOnLower?: readonly AskedPerson[];
}
const LIST: Readonly<Record<PoolTier, keyof GoesOn>> = { upper: 'goesOn', lower: 'goesOnLower' };

/** A team Tournament; a round with an Upper and a Lower level. */
interface RoundKind {
  teams: boolean;
  levels: boolean;
}

/** The ties a draw waits for, all of one part: the body of its 409 `tie_at_cut`. */
function tiesOf(error: unknown): TieWords[] | null {
  if (!(error instanceof ConflictException)) return null;
  const { code, ties } = error.getResponse() as { code?: unknown; ties?: TieWords[] };
  return code === 'tie_at_cut' && ties && ties.length > 0 ? ties : null;
}

/** Somebody level in a tie, as the words show them. */
interface Level {
  id: string;
  /** The key their name is matched by. */
  key: string | null;
  name: string;
  club: string;
  /** With their club: another of their name may go on already. None is said only of two of one name. */
  words: string;
}

const NO_CLUB = 'no club';
const keyOf = (name: string, teams: boolean): string | null =>
  teams ? fold(name.trim()) : sameNameKey({ givenName: name, familyName: null });

/** Everybody level in each tie; null when the words cannot show one, or tell two apart. */
function levelIn(ties: readonly TieWords[], teams: boolean): Level[][] | null {
  const read = ties.map((tie) =>
    tie.entrantIds.map((id, i) => {
      const club = tie.clubs[i] ?? null;
      return {
        id,
        key: keyOf(tie.names[i]!, teams),
        name: shownName(tie.names[i]),
        club: club === null ? NO_CLUB : shownName(club),
      };
    }),
  );
  const all = read.flat();
  const shown = read.map((tie) =>
    tie.flatMap(({ id, key, name, club }) => {
      const sharing = all.filter((other) => other.key === key && other.id !== id);
      const apart = sharing.every(
        (other) => club && other.club && clubNameKey(other.club) !== clubNameKey(club),
      );
      if (!name || !apart) return [];
      const withClub = club && (club !== NO_CLUB || sharing.length > 0);
      const words = withClub ? personWords({ name, club }) : name;
      return [{ id, key, name, club: club ?? NO_CLUB, words }];
    }),
  );
  return shown.flat().length === all.length ? shown : null;
}

/** A level's list, with the places in it of the names that took a place so far. */
interface AskedList {
  of: readonly AskedPerson[];
  used: Set<number>;
}

/** What the person wrote, echoed only when it can be shown. */
const echoed = ({ of }: AskedList, index: number): string =>
  shownName(of[index]!.name.trim()) ?? `name ${index + 1} of the list`;

/** Who each name of the list not used yet means in this part, and what is wrong with the others. */
function readNames(list: AskedList, level: readonly Level[], teams: boolean) {
  const picked = new Set<string>();
  const used: number[] = [];
  const missing: string[] = [];
  const several: string[] = [];
  const otherClub: string[] = [];
  list.of.forEach(({ name, club }, index) => {
    if (list.used.has(index)) return;
    const key = keyOf(name, teams);
    const named = key === null ? [] : level.filter((one) => one.key === key);
    const wanted = club
      ? named.filter((one) => clubNameKey(one.club) === clubNameKey(club))
      : named;
    const who = `${echoed(list, index)} (${named.map((one) => one.club).join(' or ')})`;
    if (named.length === 0) missing.push(echoed(list, index));
    else if (wanted.length === 0) otherClub.push(who);
    else if (wanted.length > 1) several.push(who);
    else {
      picked.add(wanted[0]!.id);
      used.push(index);
    }
  });
  const faults = [
    ...(several.length > 0
      ? [`Several of one name: ${several.join(', ')}. Say which with \`club\`.`]
      : []),
    ...(otherClub.length > 0 ? [`With another club there: ${otherClub.join(', ')}.`] : []),
  ];
  return { picked, used, missing, faults };
}

/** " of the Upper level", in a round with levels. */
const levelWords = (into: PoolTier, levels: boolean): string =>
  levels ? ` of the ${into === 'upper' ? 'Upper' : 'Lower'} level` : '';

const whoIsLevel = ({ teams }: RoundKind) =>
  `${teams ? 'Teams' : 'Fighters'} are level for the last places`;

/** Every name answered a tie of a part before: the next call must hold them all again. */
const giveAgain = ({ levels }: RoundKind): string =>
  levels
    ? 'Give again the names you gave before, too, in `goesOn` and in `goesOnLower`.'
    : 'Give again the names you gave before, too.';

/** The refusal of a part whose ties are not answered: who is level where, and whom to ask. */
function unanswered(
  ties: readonly TieWords[],
  level: readonly Level[][],
  { missing, faults }: ReturnType<typeof readNames>,
  given: boolean,
  round: RoundKind,
): McpRefusal {
  const { into } = ties[0]!;
  const lines = ties.map(({ poolId, poolName, places }, i) => {
    const pool = poolId === null ? '' : `${shownName(poolName) ?? 'One Pool'}, `;
    const names = level[i]!.map((one) => one.words).join(', ');
    return `${pool}${places} ${places === 1 ? 'place' : 'places'} for ${names}`;
  });
  return {
    refusal: [
      `${whoIsLevel(round)}${levelWords(into, round.levels)}: ${lines.join('; ')}.`,
      `Ask the person who goes on: never choose yourself, nor go by the order of these names. Then call ` +
        `again with \`${LIST[into]}\`, one entry for each who takes a place: the \`name\` alone, and the ` +
        'club shown beside it, if any, in `club`.',
      ...(given ? [giveAgain(round)] : []),
      ...(missing.length > 0 ? [`Not level there: ${missing.join(', ')}.`] : []),
      ...faults,
    ].join(' '),
  };
}

/** The pick that answers every tie of a part, or the refusal that asks for it. */
function answerTies(
  ties: readonly TieWords[],
  lists: Readonly<Record<PoolTier, AskedList>>,
  round: RoundKind,
): string[] | McpRefusal {
  const list = lists[ties[0]!.into];
  const given = lists.upper.used.size + lists.lower.used.size > 0;
  const level = levelIn(ties, round.teams);
  if (!level) {
    return {
      refusal:
        `${whoIsLevel(round)}, and MyClash cannot show or tell apart some of them here. Pick who goes ` +
        'on on the Pools page of MyClash, and draw the round there.',
    };
  }
  const read = readNames(list, level.flat(), round.teams);
  const answered = ties.every(
    ({ places }, i) => level[i]!.filter(({ id }) => read.picked.has(id)).length === places,
  );
  if (!answered || read.faults.length > 0) return unanswered(ties, level, read, given, round);
  for (const index of read.used) list.used.add(index);
  // In the ties' order, whatever the order of the list.
  return level.flat().flatMap(({ id }) => (read.picked.has(id) ? [id] : []));
}

/** The names that answered no tie, level by level, or null. */
function leftOver(
  lists: Readonly<Record<PoolTier, AskedList>>,
  { levels }: RoundKind,
): McpRefusal | null {
  const words = (['upper', 'lower'] as const).flatMap((into) => {
    const list = lists[into];
    const left = list.of.flatMap((_, i) => (list.used.has(i) ? [] : [echoed(list, i)]));
    // Without levels there is one list; a Lower one is said as it was given.
    const level = levelWords(into, levels || into === 'lower');
    return left.length === 0 ? [] : [`In no tie for the last places${level}: ${left.join(', ')}.`];
  });
  if (words.length === 0) return null;
  return {
    refusal: `${words.join(' ')} The results say who goes on there. Call again without them.`,
  };
}

/**
 * Asks the owner what a draw would do, with the picks the person's names make, until no tie waits: its
 * answer and the picks (absent when there was no tie), or the refusal to say. Any other refusal of the
 * owner's passes as it was thrown.
 */
export async function checkWithPicks<Check>(
  ask: (picks: string[][] | undefined) => Promise<Check>,
  named: GoesOn,
  round: RoundKind,
): Promise<{ check: Check; tiePicks?: string[][] } | McpRefusal> {
  const listed = (into: PoolTier): AskedList => ({ of: named[LIST[into]] ?? [], used: new Set() });
  const lists = { upper: listed('upper'), lower: listed('lower') };
  let picks: string[][] = [];
  for (;;) {
    let ties: TieWords[] | null;
    try {
      const check = await ask(picks.length > 0 ? picks : undefined);
      const left = leftOver(lists, round);
      return left ?? { check, ...(picks.length > 0 ? { tiePicks: picks } : {}) };
    } catch (error) {
      ties = tiesOf(error);
      // A part answered already asked again: the owner does not take its pick, so never ask for ever.
      if (!ties || ties[0]!.part < picks.length) throw error;
    }
    const { part } = ties[0]!;
    const answer = answerTies(ties, lists, round);
    if (!Array.isArray(answer)) return answer;
    picks = [...Array.from({ length: part }, (_, i) => picks[i] ?? []), answer];
  }
}
