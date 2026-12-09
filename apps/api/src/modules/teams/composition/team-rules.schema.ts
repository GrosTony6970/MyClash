import {
  TEAM_RULE_BOUNDS,
  teamRuleIssuesOf,
  type TeamRule,
  type TeamRuleKind,
} from '@myclash/types/team-rules';
import { z } from 'zod';

/**
 * The Zod schema of a Tournament's team rules, for the writes (slice 7a, Calls 9, 27 and 40). The
 * bounds are read from `TEAM_RULE_BOUNDS`, never typed here: one owner of the numbers, which the
 * settings form reads too. The order and "no bound set" checks are `teamRuleIssuesOf`'s, the same
 * check the form runs. A kind outside the closed list is refused (hard rule 5).
 */

const B = TEAM_RULE_BOUNDS;
const whole = (bounds: { readonly min: number; readonly max: number }) =>
  z.number().int().min(bounds.min).max(bounds.max);

const teamRuleSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('size'),
      min: whole(B.size).optional(),
      max: whole(B.size).optional(),
    })
    .strict(),
  z.object({ kind: z.literal('reserves'), max: whole(B.reserves) }).strict(),
  z.object({ kind: z.literal('club_same'), min: whole(B.clubCount) }).strict(),
  z.object({ kind: z.literal('club_mixed'), max: whole(B.clubCount) }).strict(),
  z.object({ kind: z.literal('women'), min: whole(B.women) }).strict(),
  z
    .object({
      kind: z.literal('member_rating'),
      min: whole(B.memberRating).optional(),
      max: whole(B.memberRating).optional(),
      unratedAs: whole(B.unratedAs),
    })
    .strict(),
  z
    .object({
      kind: z.literal('team_rating_total'),
      max: whole(B.teamTotal),
      unratedAs: whole(B.unratedAs),
    })
    .strict(),
]);

/**
 * The schema and the kinds list name the same kinds, both ways: a kind with no Zod variant fails
 * to compile. A `never` assignment would pin nothing; a type parameter does.
 */
type AssertNever<T extends never> = T;
type SchemaKind = z.infer<typeof teamRuleSchema>['kind'];
export type TeamRuleSchemaMatchesTheKinds = [
  AssertNever<Exclude<TeamRuleKind, SchemaKind>>,
  AssertNever<Exclude<SchemaKind, TeamRuleKind>>,
];

export const teamRulesSchema: z.ZodType<TeamRule[]> = z
  .array(teamRuleSchema)
  // Never alone: eight rules repeat a kind, which the refine below refuses first. Kept as defence.
  .max(B.rules.max)
  .superRefine((rules, ctx) => {
    const seen = new Set<string>();
    rules.forEach((rule, index) => {
      if (seen.has(rule.kind)) {
        ctx.addIssue({ code: 'custom', path: [index, 'kind'], message: 'One rule per kind' });
      }
      seen.add(rule.kind);
    });
    // A number out of its bounds is the field's own `.min`/`.max` issue above.
    for (const issue of teamRuleIssuesOf(rules)) {
      if (issue.issue === 'range') continue;
      const index = rules.findIndex((rule) => rule.kind === issue.kind);
      ctx.addIssue({ code: 'custom', path: [index], message: issue.issue });
    }
  });
