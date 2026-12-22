/**
 * The words of the query panel's answers (rulings 1138, 1140): one translator per answer, in the
 * screen's language for the panel and in English for Claude (the MCP door), so the two doors share
 * one owner of every word. The texts live in the queryAnswers namespace of the i18n package, which
 * no browser loads.
 *
 * Every key is written whole, as one literal: the i18n sweep reads this directory as text, and a
 * key built from parts would hide it from the orphan check. For the same reason the key type below
 * names a namespace through a type parameter, never in a template of its own.
 */
import {
  createTranslator,
  messages,
  type KnownTranslationKey,
  type Locale,
  type TranslationValues,
} from '@myclash/i18n';
import { formatTime as formatClock } from '@myclash/time';
import {
  isKnownStatus,
  standingsColumnWordKey,
  statusLabelKey,
  type StatusLabelDomain,
} from '@myclash/types/word-keys';
import type { EntrantKind } from '../events/tournament-kind';
import { FIND_MOST } from './tournament-query.tools';
import type { RankMetric, ToolResult } from './tournament-query.types';

type KeysOf<Namespace extends string> = Extract<KnownTranslationKey, `${Namespace}.${string}`>;
/** A key the shared word maps of `@myclash/types/word-keys` hand out (typed a string there). */
type SharedWordKey = KeysOf<'common.status'> | KeysOf<'common.standings'>;
export type QueryKey =
  | KeysOf<'queryAnswers'>
  | 'common.unknownName.fighter'
  | 'common.unknownName.referee'
  | 'common.unknownName.person'
  | SharedWordKey;
/**
 * The translator an answer is worded with. It carries the language it speaks, so the times of the
 * answer print in the same format as its words (ruling 1142).
 */
export type QueryWords = ((key: QueryKey, values?: TranslationValues) => string) & {
  readonly locale: Locale;
};

export function queryWords(locale: Locale): QueryWords {
  const translate = createTranslator(messages[locale]);
  return Object.assign((key: QueryKey, values?: TranslationValues) => translate(key, values), {
    locale,
  });
}

/** Every column, card line, item and metric label, worded once per answer. */
export function columnWords(t: QueryWords) {
  return {
    match: t('queryAnswers.column.match'),
    pool: t('queryAnswers.column.pool'),
    pools: t('queryAnswers.column.pools'),
    lice: t('queryAnswers.column.lice'),
    fighter: t('queryAnswers.column.fighter'),
    fighters: t('queryAnswers.column.fighters'),
    team: t('queryAnswers.column.team'),
    teams: t('queryAnswers.column.teams'),
    member: t('queryAnswers.column.member'),
    place: t('queryAnswers.column.place'),
    club: t('queryAnswers.column.club'),
    status: t('queryAnswers.column.status'),
    scheduled: t('queryAnswers.column.scheduled'),
    rank: t('queryAnswers.column.rank'),
    round: t('queryAnswers.column.round'),
    winner: t('queryAnswers.column.winner'),
    currentMatch: t('queryAnswers.column.currentMatch'),
    queue: t('queryAnswers.column.queue'),
    schedule: t('queryAnswers.column.schedule'),
    matches: t('queryAnswers.column.matches'),
    wins: t('queryAnswers.column.wins'),
    losses: t('queryAnswers.column.losses'),
    doubles: t('queryAnswers.column.doubles'),
    afterblows: t('queryAnswers.column.afterblows'),
    winRate: t('queryAnswers.column.winRate'),
    assignments: t('queryAnswers.column.assignments'),
    completedMatches: t('queryAnswers.column.completedMatches'),
    completed: t('queryAnswers.column.completed'),
    remaining: t('queryAnswers.column.remaining'),
    averageDuration: t('queryAnswers.column.averageDuration'),
    projectedFinish: t('queryAnswers.column.projectedFinish'),
    programmeBlocks: t('queryAnswers.column.programmeBlocks'),
    matchesCompleted: t('queryAnswers.column.matchesCompleted'),
    matchesRemaining: t('queryAnswers.column.matchesRemaining'),
    averageMatchDuration: t('queryAnswers.column.averageMatchDuration'),
    weapon: t('queryAnswers.column.weapon'),
    lag: t('queryAnswers.column.lag'),
    referees: t('queryAnswers.column.referees'),
  };
}

/** A ranking's title and its metric's column: one title per metric ("matches played"). */
const METRIC_WORDS: Record<RankMetric, { title: QueryKey; column: QueryKey }> = {
  wins: { title: 'queryAnswers.title.topByWins', column: 'queryAnswers.column.wins' },
  win_rate: { title: 'queryAnswers.title.topByWinRate', column: 'queryAnswers.column.winRate' },
  doubles_rate: {
    title: 'queryAnswers.title.topByDoublesRate',
    column: 'queryAnswers.column.doublesRate',
  },
  afterblow_rate: {
    title: 'queryAnswers.title.topByAfterblowRate',
    column: 'queryAnswers.column.afterblowRate',
  },
  matches_played: {
    title: 'queryAnswers.title.topByMatchesPlayed',
    column: 'queryAnswers.column.matches',
  },
};

/** A team ranking's title per metric ("Top teams by wins"); its columns are the Fighters'. */
const TEAM_METRIC_TITLES: Record<RankMetric, QueryKey> = {
  wins: 'queryAnswers.title.topTeamsByWins',
  win_rate: 'queryAnswers.title.topTeamsByWinRate',
  doubles_rate: 'queryAnswers.title.topTeamsByDoublesRate',
  afterblow_rate: 'queryAnswers.title.topTeamsByAfterblowRate',
  matches_played: 'queryAnswers.title.topTeamsByMatchesPlayed',
};

export function metricWords(t: QueryWords, metric: RankMetric, kind: EntrantKind = 'individual') {
  const words = METRIC_WORDS[metric];
  const title = kind === 'team' ? TEAM_METRIC_TITLES[metric] : words.title;
  return { title: t(title), column: t(words.column) };
}

/**
 * The heading of one entrant and of the two sides of a bout, Fighter(s) or Team(s) (1110), and
 * the word of a row nobody named.
 */
export function entrantWords(t: QueryWords, kind: EntrantKind) {
  return kind === 'team'
    ? {
        one: t('queryAnswers.column.team'),
        many: t('queryAnswers.column.teams'),
        unnamed: t('common.unknownName.person'),
      }
    : {
        one: t('queryAnswers.column.fighter'),
        many: t('queryAnswers.column.fighters'),
        unnamed: t('common.unknownName.fighter'),
      };
}

/**
 * The word of a stored state (a bout's or a Registration's), from the one map every screen words
 * it with. A state the map does not know (one the database gained after this build) is shown as
 * it is: the maps are pinned to their column's CHECK list, so only a new state comes here.
 */
export function statusWord(
  t: QueryWords,
  domain: Extract<StatusLabelDomain, 'match' | 'registration'>,
  status: string,
): string {
  return isKnownStatus(domain, status)
    ? t(statusLabelKey(domain, status) as SharedWordKey)
    : status;
}

/** A standings column's header: its stat's word, or a custom ruleset's own label. */
export function standingsHeader(t: QueryWords, column: { key: string; label: string }): string {
  const key = standingsColumnWordKey(column.key);
  return key ? t(key as SharedWordKey) : column.label;
}

/** The two sides of a bout, a side not known yet worded as to be decided. */
export function versus(
  t: QueryWords,
  red: string | null | undefined,
  blue: string | null | undefined,
) {
  const tbd = t('queryAnswers.cell.toBeDecided');
  return t('queryAnswers.cell.versus', { red: red ?? tbd, blue: blue ?? tbd });
}

export function table(
  title: string,
  columns: string[],
  rows: Array<Record<string, string | number>>,
  toolName: string,
  args: Record<string, unknown>,
  notes?: string[],
): ToolResult {
  return {
    render_hint: 'table',
    title,
    columns,
    rows,
    metadata: { tool_name: toolName, arguments: args, row_count: rows.length, notes },
  };
}

/** How to see the rest of a cut list: more rows, or a closer question. People are asked by name. */
const SEE_THE_REST = {
  people: { more: 'queryAnswers.note.askMore', closer: 'queryAnswers.note.askPrecise' },
  matches: {
    more: 'queryAnswers.note.askMoreMatches',
    closer: 'queryAnswers.note.askPreciseMatches',
  },
} as const satisfies Record<string, { more: QueryKey; closer: QueryKey }>;

/**
 * The notes of a list `find_fighters` or `find_matches` cuts at `max` rows: what it shows (`said`),
 * then how to see the rest. A call that asked for the most already can only ask a closer question.
 */
export function cutNotes(
  t: QueryWords,
  said: string[],
  max: number,
  of: keyof typeof SEE_THE_REST = 'people',
): string[] {
  const ask = SEE_THE_REST[of];
  return [...said, max < FIND_MOST ? t(ask.more, { most: FIND_MOST }) : t(ask.closer)];
}

/** The least number of bouts a ranking asks for, said when it asks for one at all. */
export function minMatchesNotes(t: QueryWords, least: number): string[] | undefined {
  return least > 0 ? [t('queryAnswers.note.minMatches', { n: least })] : undefined;
}

/** An answer with no row: its note says why, the notes after it say more. */
export function empty(
  t: QueryWords,
  note: QueryKey,
  toolName: string,
  args: Record<string, unknown>,
  notes: string[] = [],
): ToolResult {
  return {
    render_hint: 'empty',
    title: t('queryAnswers.title.noResults'),
    metadata: { tool_name: toolName, arguments: args, row_count: 0, notes: [t(note), ...notes] },
  };
}

/**
 * Several people answer to the text: name each one (never an id) so the model can ask again. The
 * title is the one of their noun (fighters, referees): French agrees the verb with it.
 */
export function severalPeople(
  t: QueryWords,
  title: QueryKey,
  people: Array<{ label: string; value: string }>,
  text: unknown,
  toolName: string,
  args: Record<string, unknown>,
): ToolResult {
  return {
    render_hint: 'list',
    title: t(title, { text: String(text).trim() }),
    items: people,
    metadata: {
      tool_name: toolName,
      arguments: args,
      row_count: people.length,
      notes: [t('queryAnswers.note.askPrecise')],
    },
  };
}

/** A rate as a percentage in the answer's language: "42%", "42 %" in French. */
export function percent(t: QueryWords, value: number) {
  return t('queryAnswers.cell.percent', { n: Math.round(value * 100) });
}

export function formatDuration(t: QueryWords, ms: number) {
  const seconds = Math.round(ms / 1000);
  return t('queryAnswers.cell.duration', {
    minutes: Math.floor(seconds / 60),
    seconds: seconds % 60,
  });
}

/** A time of day on the Event's wall clock, in the screen's format (ruling 1142). */
export function formatTime(t: QueryWords, value: string | null | undefined, zone: string) {
  return formatClock(value, t.locale, undefined, zone);
}

export function formatProjectedFinish(t: QueryWords, msFromNow: number, zone: string) {
  return formatTime(t, new Date(Date.now() + msFromNow).toISOString(), zone);
}

/** How far a lice's next bout is from its planned time. */
export function scheduleLabel(t: QueryWords, nextScheduled: string | null | undefined) {
  if (!nextScheduled) return t('queryAnswers.cell.noSchedule');
  const delta = Math.round((Date.now() - new Date(nextScheduled).getTime()) / 60000);
  if (Math.abs(delta) < 5) return t('queryAnswers.cell.onTime');
  return delta > 0
    ? t('queryAnswers.cell.behind', { n: delta })
    : t('queryAnswers.cell.ahead', { n: Math.abs(delta) });
}
