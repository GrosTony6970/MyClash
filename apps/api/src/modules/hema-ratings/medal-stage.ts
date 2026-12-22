import { fold } from '../../common/fold';
import type { ResultEntry } from './hema-ratings-results';

export type StageKind =
  'final' | 'bronze' | 'semi' | 'earlier' | 'pool' | 'consolation' | 'bracket' | 'unknown';

/**
 * The stage texts read on real pages, in lower case. Each organiser types their own. A number that
 * ends a text ("Semifinal 2", "Pool4") names the bout or the group and is left out here.
 */
const KNOWN_TEXTS: Partial<Record<StageKind, string[]>> = {
  final: ['gold medal match', 'final', 'gold match', 'gold final', 'gold'],
  bronze: ['bronze medal match', 'bronze final', 'third place'],
  semi: ['semifinals', 'semifinal', 'semi final', 'semi-final', '1/2', 'final 1/2'],
  earlier: [
    ...['1/4', 'final 1/4', '1/4 final', '1/8', 'final 1/8', '1/8 final', '1/8th finals'],
    ...['1/16', '1/16 final', '1/16th finals', '1/32 final'],
    ...['quarterfinal', 'quarterfinals', 'quarter final', 'quarter finals'],
    ...['eighthfinal', 'eighth-finals', 'sixteenthfinal', 'sixteenth final', '16th-finals'],
    ...['final 16th', '8th', '16th', 'top 8', 'top 16', 'top 32', 'top 64'],
    ...['best 16', 'best 32', 'best 64', 'round of 64'],
  ],
  pool: [
    ...['pool', 'pools', '1 pool', 'phase2.pool', 'big pools'],
    ...['elimination pool', 'elimination pools', 'final pool', 'finals pool', 'playoff pools'],
    ...['first phase pools', 'second phase pools'],
  ],
  consolation: ['consolation semifinals', 'consolation bracket'],
  bracket: ['elimination bracket', 'elimination', 'elimination round'],
};
const KNOWN = new Map(
  Object.entries(KNOWN_TEXTS).flatMap(([kind, texts]) =>
    texts.map((text) => [text, kind as StageKind] as const),
  ),
);

/** The words of a text not known. The order is the design: "final" is in the name of most rounds. */
const LOOSE: ReadonlyArray<[StageKind, RegExp]> = [
  ['consolation', /consolation|loser|placement|repechage/],
  ['semi', /\b(?:semi|demi)/],
  ['earlier', /quart|eighth|sixteenth|huitieme|seizieme/],
  // A fraction before the pool word names the round ("1/2 Pool 1"); after it, the text stays a pool.
  ['pool', /^[^/]*(?:pool|poule|\bgroup)/],
  ['semi', /\b1\/2\b/],
  ['earlier', /\b1\/(?:4|8|16|32|64)(?:th)?\b/],
  // After the rounds: "3rd quarterfinal" and "Bronze Pool" are not the match for the third place.
  [
    'bronze',
    /bronze|petite finale|small final|\b(?:3rd|third|3e|3eme|troisieme)\b(?![ -](?:round|phase|stage|tour|elimination))/,
  ],
  ['bracket', /elimination/],
];

/**
 * The only words a final not known may hold. Any other word or number may name another round
 * ("32nd finals", "Pre-final", "Final 5-6", "Viertelfinale"), so the text is then unknown.
 */
const FINAL_WORDS = new Set(
  'final finals finale finales gold golden medal match bout fight grand grande big the'.split(' '),
);
const mayBeTheFinal = (text: string) =>
  /final|gold/.test(text) && text.split(' ').every((word) => FINAL_WORDS.has(word));

/**
 * A pool for certain: one pool word, then exactly one number or one letter ("Poule 3", "Pool Set 2").
 * Anything more may name a round of the bracket ("Poule 8e", "Pool R16", "Pool 1/4").
 */
const PLAIN_POOL =
  /^(?:pools?|poules?|groups?|groupes?|gruppe|girone|grupo|grupa)(?: (?:set|no))?(?: ?\d+| \p{L})$/u;

/**
 * The round a stage text names. `known` is true for a text of the table and for a plain pool. Only
 * known texts may give a sure medal.
 */
export function classifyStage(text: string): { kind: StageKind; known: boolean } {
  const written = text.replace(/\s+/g, ' ').trim().toLowerCase();
  const exact = KNOWN.get(written);
  if (exact) return { kind: exact, known: true };

  // "Final 16" is a round of 16: a number after "final" or "gold" is never left out.
  const unnumbered = KNOWN.get(written.replace(/(?<=[a-z]) ?\d+$/, ''));
  if (unnumbered && unnumbered !== 'final') return { kind: unnumbered, known: true };

  const folded = fold(written);
  if (PLAIN_POOL.test(folded)) return { kind: 'pool', known: true };
  const loose = LOOSE.find(([, words]) => words.test(folded))?.[0];
  return { kind: loose ?? (mayBeTheFinal(folded) ? 'final' : 'unknown'), known: false };
}

export interface MedalReading {
  rank: 1 | 2 | 3;
  /** False: the Fighter must check it, and it is never ticked for them. */
  sure: boolean;
  /** The bout the medal is read from. */
  fight: { stage: string; outcome: 'WIN' | 'LOSS' };
}

/**
 * The medal the bouts of one Division at one event show, or null. A medal missed costs the Fighter
 * one typed row; a wrong one goes on a public profile. So a doubt gives null or `sure: false`.
 */
export function proposeMedal({ fights }: Pick<ResultEntry, 'fights'>): MedalReading | null {
  const read = fights.map((fight) => ({ ...fight, ...classifyStage(fight.stage) }));
  const of = (...kinds: StageKind[]) => read.filter((fight) => kinds.includes(fight.kind));
  const [final, ...moreFinals] = of('final');
  const [bronze, ...moreBronzes] = of('bronze');
  const semis = of('semi');
  const semiWon = semis.some((fight) => fight.outcome === 'WIN');
  // A bout of another bracket, or of a round nobody can name, may belong to another story than the
  // medal's; so does a round lost before it. A plain pool says nothing about the bracket, but another
  // text with a pool word may name a round of it ("Halbfinale Pool 1").
  const addsUp =
    of('unknown', 'consolation').length === 0 &&
    of('pool').every((fight) => fight.known) &&
    of('earlier', 'bracket').every((fight) => fight.outcome === 'WIN');

  if (final) {
    const { stage, outcome, known } = final;
    if (moreFinals.length > 0 || outcome === 'DRAW') return null;
    if (semis.length > 0 && !semiWon) {
      // Not read as the gold medal match: that "Final" is probably the match for the third place. A
      // bronze match listed beside it decides instead.
      const third = bronze ?? final;
      if (moreBronzes.length > 0 || third.outcome !== 'WIN') return null;
      return { rank: 3, sure: false, fight: { stage: third.stage, outcome: third.outcome } };
    }
    // A bracket with one life leads to the final by wins only, and past no bronze match. With two
    // lives (double elimination) a finalist may have lost a round: a medal, but not a sure one.
    const sure = known && addsUp && !bronze && semis.every((fight) => fight.outcome === 'WIN');
    return { rank: outcome === 'WIN' ? 1 : 2, sure, fight: { stage, outcome } };
  }

  if (bronze) {
    // A bronze match lost is a fourth place.
    if (moreBronzes.length > 0 || bronze.outcome !== 'WIN') return null;
    const fight = { stage: bronze.stage, outcome: bronze.outcome };
    return { rank: 3, sure: bronze.known && addsUp && !semiWon, fight };
  }

  // The event lists no bronze match: some give a bronze to both beaten semi-finalists, some to none.
  const [semi] = semis;
  if (!semi || semis.some((fight) => fight.outcome !== 'LOSS')) return null;
  return { rank: 3, sure: false, fight: { stage: semi.stage, outcome: 'LOSS' } };
}
