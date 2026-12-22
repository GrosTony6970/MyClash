/**
 * A team Tournament's team rules (docs/HIERARCHY.md, Team rule; slice 7 plan, rulings 1218-1222):
 * the closed list of kinds, the lenient reader of a stored list, the bounds of their numbers, and
 * the verdict types the API sends. Types and plain functions on a subpath, no zod: the settings
 * form and the Teams screen read them without the engine's schema, and no page loads them through
 * the package root. A rule is data with numbers, never code (hard rule 5): each kind has one judge
 * in the API.
 */

/**
 * Every kind of team rule, in the order the screens list them (Call 1): the Club rules, then the
 * women rule (slice 7b, Call 54), then the rating rules.
 */
export const TEAM_RULE_KINDS = [
  'size',
  'reserves',
  'club_same',
  'club_mixed',
  'women',
  'member_rating',
  'team_rating_total',
] as const;

export type TeamRuleKind = (typeof TEAM_RULE_KINDS)[number];

const BEFORE_SIZE_LOCK: readonly TeamRuleKind[] = TEAM_RULE_KINDS.filter((kind) => kind !== 'size');

/**
 * The kinds whose finding the organiser may accept (Call 36). Before a bout of the team starts,
 * a `size` finding is fixed by changing the team's size in its dialog, so it is not acceptable;
 * once the size is locked, it is. The one owner of this list: the DTOs take
 * `acceptableKindsFor(true)`, the widest set, and the API narrows it per team.
 */
export function acceptableKindsFor(sizeLocked: true): typeof TEAM_RULE_KINDS;
export function acceptableKindsFor(sizeLocked: boolean): readonly TeamRuleKind[];
export function acceptableKindsFor(sizeLocked: boolean): readonly TeamRuleKind[] {
  return sizeLocked ? TEAM_RULE_KINDS : BEFORE_SIZE_LOCK;
}

/**
 * One team rule. A missing bound of a range is no bound; `unratedAs` is what an unrated Fighter
 * counts as (ruling 1221). `women`: at least `min` women on the seats (ruling 1224).
 */
export type TeamRule =
  | { kind: 'size'; min?: number; max?: number }
  | { kind: 'reserves'; max: number }
  | { kind: 'club_same'; min: number }
  | { kind: 'club_mixed'; max: number }
  | { kind: 'women'; min: number }
  | { kind: 'member_rating'; min?: number; max?: number; unratedAs: number }
  | { kind: 'team_rating_total'; max: number; unratedAs: number };

/**
 * The kinds list and the union name the same kinds, both ways: a kind added to one and not the
 * other fails to compile. A `never` assignment would pin nothing; a type parameter does.
 */
type AssertNever<T extends never> = T;
export type TeamRuleKindsMatchTheUnion = [
  AssertNever<Exclude<TeamRuleKind, TeamRule['kind']>>,
  AssertNever<Exclude<TeamRule['kind'], TeamRuleKind>>,
];

/**
 * The bounds of every number of a team rule (Call 27), whole numbers, both ends allowed. The one
 * owner (Call 40): the API's schema and the settings form read these. `size` is the teams table's
 * own check (`teams_size_range`, migration 0281); seats + Reserves stay at most 10 (ruling 1115).
 * `clubCount` bounds `club_same.min` and `club_mixed.max`; `women` bounds `women.min`. One rule per
 * kind, so a list holds at most as many rules as there are kinds.
 */
export const TEAM_RULE_BOUNDS = {
  size: { min: 1, max: 10 },
  reserves: { min: 0, max: 9 },
  clubCount: { min: 1, max: 10 },
  women: { min: 1, max: 10 },
  memberRating: { min: 0, max: 5000 },
  teamTotal: { min: 0, max: 50000 },
  unratedAs: { min: 0, max: 5000 },
  rules: { max: TEAM_RULE_KINDS.length },
} as const;

interface Bounds {
  readonly min: number;
  readonly max: number;
}

/** A number a team rule holds. */
export type TeamRuleField = 'min' | 'max' | 'unratedAs';

interface NumberSpec {
  readonly bounds: Bounds;
  readonly required: boolean;
}

const B = TEAM_RULE_BOUNDS;
const must = (bounds: Bounds): NumberSpec => ({ bounds, required: true });
const may = (bounds: Bounds): NumberSpec => ({ bounds, required: false });

/**
 * The one table of each kind's numbers: its keys (exactly the union member's), whether each is
 * required, and its bounds. The reader and the check both read it.
 */
const RULE_NUMBERS: {
  [K in TeamRuleKind]: Record<Exclude<keyof Extract<TeamRule, { kind: K }>, 'kind'>, NumberSpec>;
} = {
  size: { min: may(B.size), max: may(B.size) },
  reserves: { max: must(B.reserves) },
  club_same: { min: must(B.clubCount) },
  club_mixed: { max: must(B.clubCount) },
  women: { min: must(B.women) },
  member_rating: {
    min: may(B.memberRating),
    max: may(B.memberRating),
    unratedAs: must(B.unratedAs),
  },
  team_rating_total: { max: must(B.teamTotal), unratedAs: must(B.unratedAs) },
};

function numberSpecsOf(kind: TeamRuleKind): [TeamRuleField, NumberSpec][] {
  return Object.entries(RULE_NUMBERS[kind]) as [TeamRuleField, NumberSpec][];
}

/** A number of a kind, for a form: its field, whether the kind needs it, and its bounds. */
export interface TeamRuleNumber {
  field: TeamRuleField;
  required: boolean;
  min: number;
  max: number;
}

/**
 * A kind's numbers in the order the settings form shows them, read from the one table above: the
 * form types no field list and no bound of its own (Call 40).
 */
export function teamRuleNumbersOf(kind: TeamRuleKind): TeamRuleNumber[] {
  return numberSpecsOf(kind).map(([field, { bounds, required }]) => ({
    field,
    required,
    ...bounds,
  }));
}

/** An object of a known kind, whole numbers in its own keys only, each required key there. */
function isTeamRule(entry: unknown): entry is TeamRule {
  if (typeof entry !== 'object' || entry === null) return false;
  const record = entry as Record<string, unknown>;
  const kind = record['kind'];
  if (typeof kind !== 'string' || !Object.hasOwn(RULE_NUMBERS, kind)) return false;
  const specs = numberSpecsOf(kind as TeamRuleKind);
  const numberKeys = Object.keys(record).filter((key) => key !== 'kind');
  return (
    specs.every(([key, spec]) => !spec.required || numberKeys.includes(key)) &&
    numberKeys.every(
      (key) => specs.some(([known]) => known === key) && Number.isInteger(record[key]),
    )
  );
}

/**
 * A stored list of team rules; `[]` is no rule. Null when the list cannot be read: not an array,
 * an entry of an unknown kind or a stray key, a number that is not whole, two rules of one kind
 * (Call 10). Null is never read as "no rule". It does not check the bounds (`teamRuleIssuesOf`,
 * the API's schema does), and it never throws: an archive restore copies the column raw.
 */
export function teamRulesOf(value: unknown): TeamRule[] | null {
  if (!Array.isArray(value)) return null;
  const kinds = new Set<string>();
  for (const entry of value) {
    if (!isTeamRule(entry) || kinds.has(entry.kind)) return null;
    kinds.add(entry.kind);
  }
  return value as TeamRule[];
}

export type RatingRule = Extract<TeamRule, { kind: 'member_rating' | 'team_rating_total' }>;

/** A rule that reads ratings: it needs the Tournament's weapon and the ratings frozen at a save. */
export function isRatingRule(rule: TeamRule): rule is RatingRule {
  return rule.kind === 'member_rating' || rule.kind === 'team_rating_total';
}

export function holdsRatingRule(rules: readonly TeamRule[]): boolean {
  return rules.some(isRatingRule);
}

/**
 * What is wrong with a rule's numbers. `field` is the number a `range` issue is about, so the form
 * prints it under that input with that number's own bounds; null for the rule as a whole (`order`,
 * `none_set`). `min` and `max` are the bounds, for the words.
 */
export type TeamRuleIssue = { kind: TeamRuleKind; min: number; max: number } & (
  { issue: 'range'; field: TeamRuleField } | { issue: 'order' | 'none_set'; field: null }
);

function issuesOfRule(rule: TeamRule): TeamRuleIssue[] {
  const values = rule as Partial<Record<TeamRuleField, number>>;
  const issues: TeamRuleIssue[] = numberSpecsOf(rule.kind)
    .filter(([key, { bounds }]) => {
      const value = values[key];
      return (
        value !== undefined &&
        !(Number.isInteger(value) && value >= bounds.min && value <= bounds.max)
      );
    })
    .map(([field, { bounds }]) => ({ kind: rule.kind, issue: 'range', field, ...bounds }));
  if (rule.kind === 'size' || rule.kind === 'member_rating') {
    const { bounds } = RULE_NUMBERS[rule.kind].min;
    const { min, max } = rule;
    if (min === undefined && max === undefined) {
      issues.push({ kind: rule.kind, issue: 'none_set', field: null, ...bounds });
    } else if (min !== undefined && max !== undefined && min > max) {
      issues.push({ kind: rule.kind, issue: 'order', field: null, ...bounds });
    }
  }
  return issues;
}

/**
 * The one check of a list's numbers (Call 40): a number that is not whole or is outside its
 * bounds (`range`, as the API's `.int()` refuses it), "at least" above "at most" (`order`), a size
 * or rating range with neither bound (`none_set`). Each issue names its field.
 */
export function teamRuleIssuesOf(rules: readonly TeamRule[]): TeamRuleIssue[] {
  return rules.flatMap(issuesOfRule);
}

/** A team's verdict on one rule (Call 3); a team's is the worst finding not accepted. */
export type TeamVerdict = 'meets' | 'incomplete' | 'breaks' | 'missing';

/** One rule judged on one team's roster, as the API sends it. */
export interface TeamRuleFinding {
  kind: TeamRuleKind;
  status: TeamVerdict;
  /** The numbers the words print, e.g. `{ size, min, max }`. */
  numbers: Record<string, number>;
  /** The members the finding names (out of a rating range, no rating taken, gender not known). */
  personIds: string[];
  reason: 'no_weapon' | 'rating_not_taken' | 'gender_unknown' | null;
  /** The API's answer to "may the organiser accept it now" (Call 36): the web never decides it. */
  acceptable: boolean;
  accepted: boolean;
}

/**
 * A finding as the organiser was shown it, sent back with her acceptance (ruling 1080): the API accepts
 * what it finds only when it is still this one. The same limit with another person over it is another
 * finding.
 */
export type ShownFinding = Pick<TeamRuleFinding, 'kind' | 'status' | 'numbers' | 'personIds'>;

/**
 * What an acceptance of `finding` sends. A finding on a contact field (the women rule) sends nobody:
 * who has no known gender is said to nobody it need not be.
 */
export function shownFindingOf(finding: TeamRuleFinding): ShownFinding {
  const { kind, status, numbers, personIds } = finding;
  return { kind, status, numbers, personIds: isContactRuleKind(kind) ? [] : personIds };
}

/** A team's roster judged against its Tournament's team rules. */
export interface TeamComposition {
  verdict: TeamVerdict | 'accepted';
  findings: TeamRuleFinding[];
  /** The stored rules could not be read (`teamRulesOf` gave null). */
  rulesUnreadable: boolean;
  /**
   * A finding of a contact kind was taken out for this reader while it was open (C12, Call 56):
   * the verdict still counts it. Absent: nothing was withheld.
   */
  withheld?: true;
}

/**
 * Whether a kind's finding speaks of a contact field, the gender of a Person (rulings 1259, 1267):
 * only a reader who may read contact fields receives such a finding (C12, Call 56). A closed
 * record, as the judges are: a new kind does not compile until it says whether it does (a rule on
 * the birth date would).
 */
export const CONTACT_RULE_KINDS: Readonly<Record<TeamRuleKind, boolean>> = {
  size: false,
  reserves: false,
  club_same: false,
  club_mixed: false,
  women: true,
  member_rating: false,
  team_rating_total: false,
};

export function isContactRuleKind(kind: TeamRuleKind): boolean {
  return CONTACT_RULE_KINDS[kind];
}

/**
 * The verdict a warning counts: a broken rule or missing data; null for an accepted, open or met
 * team, or no composition. The one owner of "breaks or misses data", on both sides of the wire.
 * An unreadable list reads `missing` here (Call 10). The screens find it first (`rulesUnreadable`,
 * or `teamRulesOf` null) and say "Team rules could not be checked"; the readiness row counts it as missing
 * data on purpose (T12), so it never reads as an all-clear.
 */
export function breakingVerdictOf(
  composition: TeamComposition | null,
): 'breaks' | 'missing' | null {
  const verdict = composition?.verdict;
  return verdict === 'breaks' || verdict === 'missing' ? verdict : null;
}
