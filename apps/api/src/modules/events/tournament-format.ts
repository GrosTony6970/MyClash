import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  FORMAT_ENDINGS,
  FORMAT_STARTS,
  formatIssues,
  phaseTypesOf,
  formatOrDamaged,
  type FormatRule,
  type PhaseType,
  type RoundTiers,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';
import { poolPhasesOf } from '../phases/pool-phases';
import { tournamentPhasesOf } from './tournament-phases';

/**
 * A Tournament's format in a save (`PATCH /tournaments/:id`, `format`): its pool rounds, who goes on
 * after each, and the ranking card (S2 part 2; `tournaments.format_json`, migration 0313).
 *
 * The schema refuses 400: a list of cuts whose length is not one less than the rounds, a number that
 * goes on outside 2 to 500, and a cut after round 2 above the cut after round 1 (more would go on to
 * round 3 than fought round 2). The save refuses 409 (`formatColumnOfSave`): a change of the cut of a
 * round whose next round is drawn (`format_round_drawn`), and a change of the card once a bout of
 * round 2 started (`ranking_card_settled`): spec, calls 8 and 19. The database refuses the rest:
 * a format below a round that exists, several rounds beside a Swiss phase, several rounds on a team
 * Tournament (0313, `entrantKindRefusal`).
 *
 * THE RACE, named: two organisers save the format at once; the last write wins, and the database
 * still refuses a format below a round that exists. A round drawn between this read and the write
 * takes the new cut: the Pools page then says that the round no longer agrees with the results.
 */
export const wayBackSchema = z.discriminatedUnion('way', [
  z.object({ way: z.literal('places') }).strict(),
  z.object({ way: z.literal('common') }).strict(),
  z.object({ way: z.literal('seats'), seats: z.number().int().min(1).max(500) }).strict(),
]);

/** The levels after a round (S2 part 3): the Lower level's number (null: everyone else), its way back. */
export const roundTiersSchema = z
  .object({ lower: z.number().int().min(2).max(500).nullable(), back: wayBackSchema })
  .strict();

export const roundCutSchema = z
  .object({
    goOn: z.number().int().min(2).max(500).nullable(),
    by: z.enum(['overall', 'by-pool-place']),
    tiers: roundTiersSchema.nullable().default(null),
  })
  .strict();

/**
 * The sentence of each rule of the cuts (`formatIssues`, the one owner the format screen reads).
 * The schema below says them; so does Claude's `check_format`, through the schema.
 */
export const RULE_MESSAGES: Record<FormatRule, string> = {
  tiers_need_upper: 'Levels need a number for the Upper level.',
  lower_seats_fill_next: 'The Lower seats must leave the Upper level a seat of the next round.',
  round_three_too_many: 'More Fighters cannot go on to round 3 than fought round 2.',
  format_empty: 'A format runs something: a start, an ending, or both.',
  rounds_need_pools: 'Two or three pool rounds need a format that starts with Pools.',
  pool_size: 'A Pool size is 3 to 12.',
  bracket_size: 'A bracket size is 4, 8, 16, 32, 64 or 128.',
};

export const tournamentFormatSchema = z
  .object({
    start: z.enum(FORMAT_STARTS),
    poolRounds: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    cuts: z.array(roundCutSchema),
    ranking: z.enum(['last-round', 'stage-first', 'score-first']),
    ending: z.enum(FORMAT_ENDINGS),
    // Their bounds are a rule of `formatIssues` (one owner), said by the screen before the save.
    poolSize: z.number().int().nullable(),
    bracketSize: z.number().int().nullable(),
  })
  .strict()
  .superRefine((format, ctx) => {
    if (format.cuts.length !== format.poolRounds - 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['cuts'],
        message: `A Tournament of ${format.poolRounds} pool rounds has ${format.poolRounds - 1} cuts.`,
      });
    }
    for (const { path, rule } of formatIssues(format)) {
      ctx.addIssue({ code: 'custom', path, message: RULE_MESSAGES[rule] });
    }
  });

/**
 * The choices a save of a format accepts, read off its schema so they cannot drift from it: the
 * pool rounds, the ranking cards, how the Fighters who go on are chosen, and the ways back of the
 * Lower level. Claude's `myclash_formats` answers them.
 */
export function formatChoices() {
  return {
    poolRounds: tournamentFormatSchema.shape.poolRounds.options.map((round) => round.value),
    rankings: tournamentFormatSchema.shape.ranking.options,
    cutKinds: roundCutSchema.shape.by.options,
    waysBack: wayBackSchema.options.map((back) => back.shape.way.value),
  };
}

export type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type AssertTrue<T extends true> = T;
/** The schema and `@myclash/types/tournament-format` describe one shape: a drift stops the compile. */
export type TournamentFormatSchemaIsTheContract = AssertTrue<
  Exact<z.infer<typeof tournamentFormatSchema>, TournamentFormat>
>;

/** The started statuses of a bout: what makes the ranking card settled. */
const STARTED = ['running', 'paused', 'completed'];

async function anyBoutStarted(db: SupabaseClient, phaseId: string): Promise<boolean> {
  const { data, error } = await db
    .from('matches')
    .select('id')
    .eq('phase_id', phaseId)
    .in('status', STARTED)
    .limit(1);
  if (error) throw databaseFailed('the read of matches', error);
  return (data ?? []).length > 0;
}

/** The levels compared field by field: a stored part 2 cut reads `tiers: null`, as a save sends it. */
const sameTiers = (a: RoundTiers | null | undefined, b: RoundTiers | null | undefined) => {
  if (!a || !b) return (a ?? null) === (b ?? null);
  const seatsOf = (t: RoundTiers) => (t.back.way === 'seats' ? t.back.seats : null);
  return a.lower === b.lower && a.back.way === b.back.way && seatsOf(a) === seatsOf(b);
};

const sameCut = (a: TournamentFormat['cuts'][number] | undefined, b: typeof a) =>
  a?.goOn === b?.goOn && a?.by === b?.by && sameTiers(a?.tiers, b?.tiers);

/**
 * Is `sent` the format stored now? The save's own equality: a save of the same format writes no
 * format, and Claude's settings draft (slice S5) drafts no change of it. A damaged stored format
 * (ruling 69) is never the same: it is replaced whole.
 */
export function sameFormat(stored: unknown, sent: TournamentFormat): boolean {
  const before = formatOrDamaged(stored);
  if (before === 'damaged') return false;
  return (
    [0, 1].every((at) => sameCut(before.cuts[at], sent.cuts[at])) &&
    before.ranking === sent.ranking &&
    before.start === sent.start &&
    before.ending === sent.ending &&
    before.poolRounds === sent.poolRounds &&
    before.poolSize === sent.poolSize &&
    before.bracketSize === sent.bracketSize
  );
}

/** What the Tournament has, in the words of the refusal below: Claude reads them out. */
const DROPPED: Record<PhaseType, { has: string; it: 'it' | 'them'; name: string }> = {
  pool: { has: 'Pools', it: 'them', name: 'Pools' },
  swiss: { has: 'Swiss rounds', it: 'them', name: 'Swiss rounds' },
  single_elim: { has: 'a bracket', it: 'it', name: 'bracket' },
  double_elim: { has: 'a bracket', it: 'it', name: 'bracket' },
};

/**
 * Throws 409 `format_drops_phase` when `sent` no longer runs a phase the Tournament has (decision
 * 19): its type, its id, and for a bracket whether a bout of it started, so the Format tab can offer
 * to delete a bracket that has not (ruling 66). The save itself never deletes. The database refuses
 * the same in a race (0322).
 */
async function assertKeepsPhases(
  db: SupabaseClient,
  tournamentId: string,
  sent: TournamentFormat,
): Promise<void> {
  const runs = phaseTypesOf(sent);
  const { types, bracket } = await tournamentPhasesOf(db, tournamentId);
  const dropped = types.find((type) => !runs.includes(type));
  if (!dropped) return;
  const isBracket = bracket?.type === dropped;
  const { has, it, name } = DROPPED[dropped];
  throw new ConflictException({
    reason: 'format_drops_phase',
    phase: dropped,
    ...(isBracket ? { phaseId: bracket.id, started: bracket.started } : {}),
    message: `This Tournament has ${has}, so its format keeps ${it}: delete the ${name} first.`,
  });
}

/** The refusal of a format change on an ended Tournament (ruling 77). */
export const tournamentCompleted = () =>
  new ConflictException({
    code: 'tournament_completed',
    message: 'This tournament has ended. Set it back to running first.',
  });

/**
 * The `format_json` column of a save that sends `sent`; none when it sends none or the same format.
 * Throws 409 when the Tournament as read is completed (ruling 77: the STORED status decides, so a
 * save that also sets it running is refused too), when it changes the cut of a round whose next
 * round is drawn, or the card once a bout of round 2 started.
 */
export async function formatColumnOfSave(
  db: SupabaseClient,
  row: { id: string; status: unknown; format_json: unknown },
  sent: TournamentFormat | undefined,
): Promise<Record<string, unknown>> {
  const tournamentId = row.id;
  const stored = row.format_json;
  if (sent === undefined || sameFormat(stored, sent)) return {};
  // A damaged stored format (ruling 69) is replaced whole: every part counts as changed.
  const read = formatOrDamaged(stored);
  const before = read === 'damaged' ? null : read;
  const cutsChanged = [0, 1].filter((at) => !before || !sameCut(before.cuts[at], sent.cuts[at]));
  const cardChanged = before?.ranking !== sent.ranking;
  const partsChanged = before?.start !== sent.start || before?.ending !== sent.ending;
  if (row.status === 'completed') throw tournamentCompleted();
  if (partsChanged) await assertKeepsPhases(db, tournamentId, sent);
  const rounds = await poolPhasesOf(db, tournamentId);
  for (const at of cutsChanged) {
    // `cuts[at]` decides who plays round `at + 2`.
    const next = rounds.find((phase) => phase.round === at + 2);
    if (next?.drawnAt) {
      throw new ConflictException({
        code: 'format_round_drawn',
        round: at + 1,
        message: `Round ${at + 2} is drawn already, so who goes on after round ${at + 1} cannot change.`,
      });
    }
  }
  const second = rounds.find((phase) => phase.round === 2);
  if (cardChanged && second && (await anyBoutStarted(db, second.id))) {
    throw new ConflictException({
      code: 'ranking_card_settled',
      message: 'A bout of round 2 has started, so the ranking card cannot change.',
    });
  }
  return { format_json: sent };
}
