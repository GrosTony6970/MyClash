/**
 * event-feedback.ts — the organiser's view of what people said.
 *
 * Pure. The one rule worth stating out loud is the suppression: a per-role
 * breakdown where a single referee answered names that referee as surely as a
 * signature would. Anonymity that holds on a big event and leaks on a small one
 * is worse than none, because people answered believing it held — so any role
 * segment below the threshold is folded into `other` rather than rendered.
 *
 * `other` obeys the same threshold. The lines add up to the headline, so a lone
 * answer left out of them is still readable by subtraction: `other` takes the
 * smallest shown role in until it holds enough answers.
 *
 * Only anonymous answers count towards the threshold: the author of a signed one
 * chose to be named, and a signed rating can be subtracted from its line.
 *
 * What this protects is WHO answered, as the form promises, not the ratings
 * themselves: a comment shows its rating, and a role where everybody gave the
 * same rating shows that rating. But not under the threshold: the page says
 * there are too few answers to show a rating, so an anonymous comment has none.
 */

export type RespondentRole = 'fighter' | 'referee' | 'instructor' | 'attendee';

/** Below this many anonymous responses, a line or the headline would give its author's rating. */
export const MIN_SEGMENT_SIZE = 3;

export interface FeedbackRow {
  respondentRole: RespondentRole;
  rating: number;
  comment: string | null;
  isAttributed: boolean;
  /** Only ever set for an attributed row — the gathering layer omits it otherwise. */
  respondentName?: string | null;
}

export interface RoleSegment {
  role: RespondentRole | 'other';
  responses: number;
  averageRating: number;
}

export interface FeedbackComment {
  /** null: anonymous, and too few anonymous answers to show a rating. */
  rating: number | null;
  comment: string;
  /** null for an anonymous response. Never a placeholder id. */
  attributedTo: string | null;
}

export interface FeedbackSummary {
  totalResponses: number;
  /** null: too few anonymous answers, and the average would give a rating away. */
  averageRating: number | null;
  segments: RoleSegment[];
  comments: FeedbackComment[];
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  // One decimal: the extra precision would imply the sample supports it.
  return Math.round((values.reduce((sum, v) => sum + v, 0) / values.length) * 10) / 10;
}

/** Would a line over these rows give away an anonymous rating? */
function exposesSomeone(rows: FeedbackRow[]): boolean {
  const anonymous = rows.filter((row) => !row.isAttributed).length;
  return anonymous > 0 && anonymous < MIN_SEGMENT_SIZE;
}

function toSegment(role: RoleSegment['role'], rows: FeedbackRow[]): RoleSegment {
  return { role, responses: rows.length, averageRating: average(rows.map((row) => row.rating)) };
}

function breakDownByRole(rows: FeedbackRow[]): RoleSegment[] {
  const byRole = new Map<RespondentRole, FeedbackRow[]>();
  for (const row of rows) {
    byRole.set(row.respondentRole, [...(byRole.get(row.respondentRole) ?? []), row]);
  }

  const shown: Array<[RespondentRole, FeedbackRow[]]> = [];
  const pooled: FeedbackRow[] = [];
  for (const [role, group] of [...byRole].sort(([a], [b]) => a.localeCompare(b))) {
    if (group.length < MIN_SEGMENT_SIZE || exposesSomeone(group)) pooled.push(...group);
    else shown.push([role, group]);
  }
  while (exposesSomeone(pooled) && shown.length > 0) {
    const smallest = Math.min(...shown.map(([, group]) => group.length));
    const [folded] = shown.splice(
      shown.findIndex(([, group]) => group.length === smallest),
      1,
    );
    pooled.push(...folded![1]);
  }

  const segments = shown.map(([role, group]) => toSegment(role, group));
  // Still exposed: fewer than three anonymous answers in all. The headline gives no average either.
  if (pooled.length > 0 && !exposesSomeone(pooled)) segments.push(toSegment('other', pooled));
  return segments;
}

export function summariseFeedback(rows: FeedbackRow[]): FeedbackSummary {
  const comments: FeedbackComment[] = rows
    .filter((row): row is FeedbackRow & { comment: string } => Boolean(row.comment?.trim()))
    .map((row) => ({
      rating: !row.isAttributed && exposesSomeone(rows) ? null : row.rating,
      comment: row.comment.trim(),
      // The flag decides, never the presence of a name: a name that leaked into
      // the row by any other route must still not be shown.
      attributedTo: row.isAttributed ? (row.respondentName ?? null) : null,
    }));

  return {
    totalResponses: rows.length,
    averageRating: exposesSomeone(rows) ? null : average(rows.map((row) => row.rating)),
    segments: breakDownByRole(rows),
    comments,
  };
}
