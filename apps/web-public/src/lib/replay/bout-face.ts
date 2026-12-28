/**
 * The picture of a finished bout, as a card (rulings 1952, 1953, 1958 to 1962): the kinds and numbers of
 * `story.ts` in, words out. `drawCard` of `lib/picture` places them. Pure.
 *
 * The winner comes first in every pair of names and numbers; in a draw, red, whom the page draws first.
 */
import { runsRounds, type SeriesPlan } from '@myclash/types';
import { boutName, type Translator } from '@myclash/ui';
import { faceOf, type CardFace, type CardWords } from '../picture/card-face';
import type { FoughtRound } from './bout-rounds';
import { winnerOf, type FinishedBout, type Pair } from './steps';
import { pictureOf, type BoutPicture, type Story } from './story';

/** A bout with the board that its page prints. */
type PrintedBout = FinishedBout & { redScore: number; blueScore: number };

type Names = { red: string; blue: string };

/** Where the bout was fought. A summary of an older server leaves some of it out. */
export interface BoutPlace {
  roundToken?: string | null;
  /** The stored label: it alone tells the bout for third place, whose token is the final's. Never shown. */
  matchLabel: string;
  phaseType: string | null;
  poolName?: string;
  weapon?: string;
  eventName?: string;
}

interface Words {
  /** The words of `replay`. */
  say: Translator;
  /** The shared ones, for the names of the rounds and of the app. */
  t: Translator;
}

/** The dash stands between the two numbers, so a score under zero has a minus. */
const scoreOf = (pair: Pair) => pair.map((one) => String(one).replace('-', '−')).join('–');

/** Two values of a bout, the winner's first. */
const pairOf = <Value>(bout: FinishedBout, { red, blue }: { red: Value; blue: Value }) =>
  winnerOf(bout) === 'blue' ? ([blue, red] as const) : ([red, blue] as const);

function sentenceOf(story: Story, { say }: Words): string {
  if (story.kind === 'lastHit') return say('replay.story.lastHit');
  if (story.kind === 'aheadFromStart') return say('replay.story.aheadFromStart');
  if (story.kind === 'leadChanges') return say('replay.story.leadChanges', { count: story.count });
  const scores = { from: scoreOf(story.from), to: scoreOf(story.to) };
  if (story.unit === 'rounds') return say('replay.story.comebackInRounds', scores);
  if (story.unit === 'duels') return say('replay.story.comebackInDuels', scores);
  return say('replay.story.comeback', scores);
}

/** What a score does not say: who won on the lower or the same one, or that nobody did (1962). */
function resultOf(bout: FinishedBout, [own, other]: Pair, names: Names, { say }: Words): string {
  const winner = winnerOf(bout);
  if (winner) return own > other ? '' : say('replay.winner', { name: names[winner] });
  return own === other ? say('replay.draw') : '';
}

/** "Round 2", "Duel 2", "Extra duel": the names that the page gives them. */
function roundNameOf(round: number, plan: SeriesPlan, { say, t }: Words): string {
  if (!plan.duels) return t('scoring.rounds.label', { current: round });
  return round > plan.rounds
    ? t('scoring.rounds.extraDuel')
    : say('replay.duel', { number: round });
}

/** Above four rounds, two share a line: ten duels and the extra one have six. */
function rowsOf(named: { name: string; score: string }[], { say }: Words): CardWords['rows'] {
  if (named.length <= 4) return named.map(({ name, score }) => ({ left: name, right: score }));
  const whole = named.map(({ name, score }) => say('replay.roundScore', { round: name, score }));
  return whole.flatMap((left, at) => (at % 2 ? [] : [{ left, right: whole[at + 1] ?? '' }]));
}

/** The sentence, the score, and in a bout of rounds their unit and the name of the round whose line is drawn. */
function saidOf(
  { story, line }: BoutPicture,
  bout: PrintedBout,
  rounds: readonly FoughtRound[],
  names: Names,
  words: Words,
) {
  const { say } = words;
  const { plan } = bout;
  const inRounds = runsRounds(plan);
  const won = { red: bout.redRoundWins, blue: bout.blueRoundWins };
  const score = pairOf(bout, inRounds ? won : { red: bout.redScore, blue: bout.blueScore });

  let lineName = '';
  if (inRounds && line) {
    const round = roundNameOf(rounds.at(-1)!.round, plan, words);
    const end = pairOf(bout, line.points.at(-1)!);
    lineName = say('replay.roundScore', { round, score: scoreOf(end) });
  }
  if (story) {
    // A comeback ends on the score already.
    const under = story.kind === 'comeback' ? '' : scoreOf(score);
    return { sentence: sentenceOf(story, words), score: under, detail: lineName };
  }
  const unit = inRounds ? say(plan.duels ? 'replay.inDuels' : 'replay.inRounds') : '';
  const result = resultOf(bout, score, names, words);
  const detail = [result && unit, lineName].filter(Boolean).join(' · ');
  return { big: scoreOf(score), sentence: result || unit, detail };
}

/** The stored label of the bout for third place: `bracketBoutLabel` of the API writes it. */
const BRONZE_LABEL = 'BRONZE';

function footOf({ matchLabel, weapon, eventName, ...place }: BoutPlace, { t }: Words) {
  const bronze = matchLabel === BRONZE_LABEL;
  const round = bronze ? t('common.bracket.bronzeMatch') : boutName(place, t);
  const where = [round, weapon].filter(Boolean).join(', ');
  return { left: [where, eventName ?? ''].filter(Boolean), right: t('app.name') };
}

/**
 * Null: this bout has no picture (`pictureOf`). `names`: as the page READ them, an unread one empty.
 * `rounds`: made of rows that are in their place (ruling 1970).
 */
export function boutFaceOf(
  bout: PrintedBout,
  rounds: readonly FoughtRound[],
  names: Names,
  place: BoutPlace,
  say: Translator,
  t: Translator,
): CardFace | null {
  const picture = pictureOf(bout, rounds, names);
  if (!picture) return null;
  const { kind, line, rows } = picture;
  const words: Words = { say, t };
  const [first, second] = pairOf(bout, names);
  const points = line?.points.map((point) => pairOf(bout, point));
  const drawn = points && {
    hers: points.map(([own]) => own),
    other: points.map(([, other]) => other),
    even: !winnerOf(bout) && bout.redScore === bout.blueScore,
  };
  const scores = rows.map((pair, at) => ({
    name: roundNameOf(rounds[at]!.round, bout.plan, words),
    score: scoreOf(pair),
  }));
  return faceOf(
    {
      kicker: `${first}\u00a0–\n${second}`,
      ...saidOf(picture, bout, rounds, names, words),
      wholeSentence: true,
      line: drawn ?? null,
      rows: rowsOf(scores, words),
    },
    { ground: kind === 'story' ? 'paper' : 'red', portrait: false, foot: footOf(place, words) },
  );
}
