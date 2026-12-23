/**
 * apply-conflicts.ts — the conflicts of an Apply that the person may read in their own words
 * (`apply_draft`, `reject_draft`; design §4b): an allow-list, by code. Any other is said in the chat's
 * generic words.
 */
import { PEOPLE_DRAFT_CLOSED_CODE } from '@myclash/types/people-draft-closed';
import { ConflictException } from '@nestjs/common';
import { refusalCodeOf } from '../../../common/refusal-code';
import { ROUND_REFUSALS } from '../../organizer-ai-assistant/pool-round-action';
import { TEAMS_CHANGED_MEANWHILE, TEAMS_OVER } from '../../organizer-ai-assistant/team-kinds';
import { STOPPED } from '../../organizer-ai-assistant/team-out-action';
import type { McpRefusal } from './mcp-answer';

/**
 * The conflicts that pass in their own words, with no id, at any time, for any draft: the draft
 * engine's four (`event_changed` is an Event draft whose Event is not as shown,
 * `event-actions.ts`; `PEOPLE_DRAFT_CLOSED_CODE` a people draft MyClash closed itself), the Publish
 * button's status changed under a status draft (`event-status-switch.ts`), and a piste name the Event
 * has taken since the draft was shown (`lice_name_taken`, before the claim only, `lice-actions.ts`),
 * and a piste where a bout has been fought (`lice_has_started_bouts`, before the claim or from the
 * pistes' owner after it, `piste-bouts.ts`).
 */
const OUR_CONFLICTS = new Set([
  'draft_closed',
  PEOPLE_DRAFT_CLOSED_CODE,
  'schedule_collision',
  'event_changed',
  'event_status_changed',
  'lice_name_taken',
  'lice_has_started_bouts',
]);

/** What any draft of the teams says (slice S9): a Tournament that is over, and a write that wrote nothing. */
const TEAM_CONFLICTS = new Set<string>([TEAMS_OVER.code, TEAMS_CHANGED_MEANWHILE.code]);

/**
 * The conflicts one kind of draft says (slices S5, S6), passed only for a draft that holds
 * that kind: another kind's owner saying the same code is not ours to pass. A Tournament's Publish
 * or Unpublish whose Tournament started or ended since (`tournament_status_changed`, before the
 * claim or from the owner after it, `event-status-switch.ts`). A settings draft
 * (`tournament-settings-checks.ts`): the settings save's own refusals before the claim, and after
 * it the ones of its one update, a trigger's (`entrant-kind-refusal.ts`), a rules write landing in
 * between (`rules_changed_since_read`), an ended Tournament (`tournament_completed`); each after
 * the claim refuses before any write. A delete (`tournament-delete-action.ts`) whose Tournament
 * started or ended (`tournament_started`), or has a bout that started (`tournament_has_results`),
 * before the claim or from the owner's 403 after it. A registrations draft
 * (`registrations-add-action.ts`) whose Tournament is over, or has fewer places left than the draft
 * registers people, before the claim only: after it, one person's refusal is in the report. A removal
 * draft (`registrations-remove-action.ts`) with somebody who cannot be taken out: a bout started, a
 * forfeit, a locked referee board, before the claim only too. A pool round (`pool-round-action.ts`), in
 * its draft's own words: a round drawn since, before the claim or from its owner after it
 * (`round_already_drawn`), and one that moved under the write (`round_changed_meanwhile`); a draw also
 * whose round before is open again, whose later round is drawn, or over a bout that started. None says
 * that nothing was changed: a draw may have prepared the round before it refused. A referee list draft
 * (`referee-roster-action.ts`) with somebody to take off who cannot leave the list: they have refereed, or
 * the referees are locked; before the claim only, for after it one person's refusal is in the report. A
 * draft of a Pool's referees (`pool-crew-action.ts`): the referees locked since, or a bout or a referee of
 * the Pool that moved under its first write, which wrote nothing. A plan of auto-assign
 * (`auto-assign-action.ts`): the referees locked since, before the claim or in the write itself, which then
 * wrote nothing. A draft of teams (`teams-save-action.ts`): its Tournament over, before the claim, or
 * something that moved under its one write, which then wrote nothing; so do the delete of one
 * (`team-delete-action.ts`), a Team draw (`team-draw-action.ts`) and the ratings read again
 * (`team-ratings-action.ts`). A team taken out or
 * brought back (`team-out-action.ts`): the same two, and a press that stopped after it wrote the status, which
 * says how to repair it. A draft that generates the Pools (`generate-pools-write.ts`): another write of the
 * Tournament came first, the Tournament has its Pools already, or a later round is drawn; it wrote
 * nothing (ruling 1083). A draft that generates the bracket (`generate-bracket-write.ts`): another write came
 * first, or the Tournament has its bracket already; it wrote nothing (ruling 1087).
 */
const KIND_CONFLICTS: ReadonlyMap<string, ReadonlySet<string>> = new Map<string, Set<string>>([
  ['set_tournament_status', new Set(['tournament_status_changed'])],
  [
    'update_tournament',
    new Set([
      'tournament_started_ruleset',
      'tournament_completed',
      'format_drops_phase',
      'format_round_drawn',
      'ranking_card_settled',
      'rules_changed_since_read',
      'entrant_kind_field',
      'team_default_size_outside_rule',
      'duels_on_individual',
      'entrant_kind_settled',
      'kind_locked_by_phase',
      'format_below_rounds',
      'swiss_with_pool_rounds',
      'league_link_blocks_team',
    ]),
  ],
  ['delete_tournament', new Set(['tournament_started', 'tournament_has_results'])],
  ['register', new Set(['tournament_over', 'tournament_full'])],
  [
    'unregister',
    new Set(['registration_has_started_bouts', 'registration_in_forfeit', 'referee_board_locked']),
  ],
  [
    'generate_pools',
    new Set(['pools_changed_meanwhile', 'pool_phase_exists', 'later_round_drawn']),
  ],
  ['generate_bracket', new Set(['bracket_changed_meanwhile', 'bracket_exists'])],
  ['prepare_pool_round', new Set(['round_already_drawn', 'round_changed_meanwhile'])],
  ['draw_pool_round', new Set(Object.keys(ROUND_REFUSALS))],
  ['update_referees', new Set(['referee_has_refereed', 'referee_board_locked'])],
  ['set_pool_crew', new Set(['referee_board_locked', 'referee_pool_changed'])],
  ['auto_assign_referees', new Set(['referee_board_locked'])],
  ['save_teams', TEAM_CONFLICTS],
  ['delete_team', TEAM_CONFLICTS],
  ['draw_teams', TEAM_CONFLICTS],
  ['refresh_team_ratings', TEAM_CONFLICTS],
  ['set_team_out', new Set([...TEAM_CONFLICTS, STOPPED.out.code, STOPPED.back.code])],
]);

/**
 * An allowed conflict in its own words: one any draft passes, or one of a kind `kinds` holds (the
 * draft's actions, as shown). Some owners name their refusal `reason`, not `code` (review M1): both
 * are read (`refusalCodeOf`). Only `message` passes, never the rest of the body.
 */
export function ourConflict(error: unknown, kinds: readonly string[] = []): McpRefusal | null {
  if (!(error instanceof ConflictException)) return null;
  const code = refusalCodeOf(error) ?? '';
  const ours = OUR_CONFLICTS.has(code) || kinds.some((kind) => KIND_CONFLICTS.get(kind)?.has(code));
  return ours ? { refusal: error.message } : null;
}
