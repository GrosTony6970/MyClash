import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { entrantKindRefusal } from '../../common/entrant-kind-refusal';
import { bracketBoutLabel } from './bracket-bout-label';
import type { BracketShape } from './bracket-shape';
import { callUntilAnswered } from './call-until-answered';
import { foughtBoutsWouldGo } from './discard-fought-bouts';
import { DEADLOCK } from './pool-rounds/pool-round-writes';

/**
 * The one call of `generate_bracket` (migrations 0351 and 0358, ruling 1087), and the only writer of a generated
 * bracket: the one it replaces goes, and the new one lands with every slot and bout, or nothing
 * changes. Every answer that is not `done` throws the 409 the Bracket page reads.
 */

/** A slot to write, by the names `generate_bracket` reads: it refuses a slot without one of them. */
export interface NewSlot {
  round: number;
  position: number;
  sourceAType: string;
  sourceARef: string;
  sourceBType: string;
  sourceBRef: string;
  /** It gets a bout, though nobody is in it yet: the schedule places it before anything is fought. */
  bout: boolean;
  /** The bronze match, whose slot's id the settings keep (`bronzeSlotId`). */
  bronze: boolean;
  /** Its bout's label (`bracketBoutLabel`): the final and the bronze match say so. */
  label: string;
}

/**
 * The slots of a bracket, nobody in them: the fill seats the entrants later. Every slot gets a bout but
 * two kinds: a bye, where nobody fights, and the reset of a grand final, which is fought only when the
 * Fighter of the losers bracket wins that final (`BracketAdvanceService` makes its bout then). `loser_of`
 * marks the bronze match in single elimination only: every place of a losers bracket has it too.
 */
export function newSlots({ phaseType, bracket }: BracketShape): NewSlot[] {
  const resetRound =
    phaseType === 'double_elim' && bracket.grandFinalReset
      ? bracket.wbRounds + bracket.lbRounds + 2
      : null;
  return bracket.slots.map((slot) => ({
    round: slot.round,
    position: slot.position,
    sourceAType: slot.sourceAType,
    sourceARef: slot.homeSource,
    sourceBType: slot.sourceBType,
    sourceBRef: slot.awaySource,
    bout: slot.sourceBType !== 'bye' && slot.round !== resetRound,
    bronze: phaseType === 'single_elim' && slot.sourceAType === 'loser_of',
    label: bracketBoutLabel(phaseType, bracket, slot),
  }));
}

/** `generate_bracket`'s answers (0351). */
type GenerateAnswer =
  | { answer: 'done' }
  | { answer: 'stale' }
  | { answer: 'exists' }
  | { answer: 'count_changed'; fought: number };

/** An unforced press while a bracket stands: the Bracket page reads the code and offers to overwrite. */
export const bracketExists = () =>
  new ConflictException({
    code: 'bracket_exists',
    message:
      'This Tournament already has its bracket, and it was not changed. Look at it on the Bracket page of MyClash.',
  });

/**
 * Another write of the Tournament came first, and this call wrote nothing. Claude says this sentence
 * (the pages have their own), and a draft is closed once it was tried. After a try whose answer was lost,
 * that one may have landed, and been replaced since: the bracket page shows what stands.
 */
const changedMeanwhile = () =>
  new ConflictException({
    code: 'bracket_changed_meanwhile',
    message:
      'Somebody else was changing this Tournament at that moment, so nothing was changed. Look at its bracket, then ask for a new draft.',
  });

/** What one press writes. */
export interface BracketWrite {
  tournamentId: string;
  /** The bracket phase a forced press replaces, or none. */
  replaces: string | null;
  /** The fought bouts that go with it, as the press confirmed them. */
  discard: number;
  phaseType: BracketShape['phaseType'];
  matchRulesId: string;
  config: Record<string, unknown>;
  slots: readonly NewSlot[];
  /** The id of the new bracket phase. */
  phaseId: string;
  /** Who pressed, or null. Never undefined: JSON drops the key, and PostgREST finds no such function. */
  actorUserId: string | null;
}

/**
 * The caller names the new phase, once a press: when the answer is lost, the same call is sent again, and
 * the function answers `done` for a bracket that stands already (0351, ruling 1088). The write records the
 * redraw in the history itself.
 */
export async function writeGeneratedBracket(
  db: SupabaseClient,
  args: BracketWrite,
  force: boolean,
): Promise<void> {
  const { data, error } = await callUntilAnswered('generate_bracket', () =>
    db.rpc('generate_bracket', {
      p_tournament: args.tournamentId,
      p_replaces: args.replaces,
      p_discard: args.discard,
      p_type: args.phaseType,
      p_match_rules: args.matchRulesId,
      p_config: args.config,
      p_slots: args.slots,
      p_phase: args.phaseId,
      p_actor: args.actorUserId,
    }),
  );
  if (error) {
    // Two writes waited on each other and Postgres ended this one (0351, THE RACES).
    if (error.code === DEADLOCK) throw changedMeanwhile();
    // The phase trigger's (0322): a switch to team, or a format without this bracket, saved after the
    // door read the Tournament.
    throw entrantKindRefusal(error) ?? databaseFailed('the call of generate_bracket', error);
  }
  const answer = data as GenerateAnswer | null;
  switch (answer?.answer) {
    case 'done':
      return;
    case 'exists':
      // A second press that waited on the first. A forced one said yes to another bracket, or to none.
      throw force ? changedMeanwhile() : bracketExists();
    case 'stale':
      throw changedMeanwhile();
    case 'count_changed':
      // Only a call that replaces a bracket counts its bouts.
      throw foughtBoutsWouldGo(args.replaces!, answer.fought);
    default:
      throw new Error(`generate_bracket answered ${JSON.stringify(data)}`);
  }
}
