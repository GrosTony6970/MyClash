import { act } from 'react';
import { expect } from 'vitest';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import {
  DEFAULT_SCORING_CONFIG,
  DEFAULT_TOURNAMENT_LOCK_CONFIG,
  type EffectiveRules,
  type TournamentScoringConfig,
} from '@myclash/types';
import { FFAMHE_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import type { OpenedPage } from '../../../archived-page.fixtures';

/** A scoring config with nothing stored, as the API's normalizer answers it. */
const SCORING_IN_FORCE: TournamentScoringConfig = {
  ...DEFAULT_SCORING_CONFIG,
  display: { sideColors: { red: 'red', blue: 'blue' }, quickPenalties: [] },
};

/**
 * What `GET /tournaments/:id` answers beside TOURNAMENT_ROW (a TF_v1 Tournament that stores no
 * settings): the engine's values, built through the owners the API calls, and TF_v1's seed as
 * `start` (the deductive afterblow).
 */
export const EFFECTIVE_RULES = {
  matchFormat: normalizeMatchFormatConfig({}),
  tf: {
    winBonus: 3,
    targetValues: { deepTarget: 2, shallowTarget: 1 },
  },
  scoring: SCORING_IN_FORCE,
  lock: { ...DEFAULT_TOURNAMENT_LOCK_CONFIG, autoLockEnabled: true },
  start: {
    matchFormat: normalizeMatchFormatConfig({}),
    tf: {
      winBonus: 3,
      targetValues: { deepTarget: 2, shallowTarget: 1 },
    },
    scoring: { ...SCORING_IN_FORCE, afterblowMode: 'deductive' },
    comparePerBout: false,
  },
  comparePerBout: false,
} satisfies EffectiveRules;

/**
 * A Tournament whose settings page DRAWS every control that saves: it has
 * drifted from its ruleset stamp, it has a logo, it sits on a built-in ruleset,
 * and each of its three phases has a venue.
 */
export const TOURNAMENT_ID = 't-1';
const TOURNAMENT = `/api/v1/tournaments/${TOURNAMENT_ID}`;
export const RECAP = `/api/v1/generated-content/tournament_recap/${TOURNAMENT_ID}`;

/** The row both the settings tabs and the wizard steps read. */
export const TOURNAMENT_ROW = {
  id: TOURNAMENT_ID,
  name: 'Longsword',
  slug: 'longsword',
  weapon: 'Longsword',
  color: null,
  status: 'draft',
  ruleset_code: 'TF_v1',
  ruleset_version: '1.0.0',
  ruleset_is_system: true,
  ruleset_base_code: null,
  ruleset_grammar: { hasAfterblow: true, hasMaxDoubles: true, hasPerBout: false },
  ruleset_config: {},
  scoring_config_json: {},
  lock_config_json: { autoLockEnabled: true },
  penalty_ruleset_id: 'pr-1',
  max_participants: null,
  max_waitlist: null,
  logo_url: 'http://img.test/logo.png',
  effectiveRules: EFFECTIVE_RULES as EffectiveRules | null,
  // An admin's read: the settings are the reader's to change (ruling 101).
  viewer_may_edit: true as boolean,
  // The phases it has (S3, `GET /tournaments/:id`): round 1 of Pools (`POOL_ROUND_ONE`), no bracket.
  phase_types: ['pool'] as string[],
  // Which bouts the table referee can present on the big screen: the database's default.
  presentation_from: 'finals',
  bracket: null as { id: string; type: string; started: boolean } | null,
};

/** `GET …/forfeit-rules` for the built-in's rules: no changes, so they are the rules in force. */
export const FORFEIT_RULES_READ = {
  ruleset: { ...FFAMHE_FORFEIT_RULES, firstBlackCard: 'match', secondBlackCard: 'tournament' },
  changes: null,
  inForce: { ...FFAMHE_FORFEIT_RULES, firstBlackCard: 'match', secondBlackCard: 'tournament' },
};

/** What every tab and every step reads, by path. */
/** Round 1 of a Tournament of one pool round, as `GET …/pool-rounds` answers it. */
export const POOL_ROUND_ONE = {
  round: 1,
  state: 'drawn',
  fighters: 8,
  pools: 1,
  boutsLeftBefore: null,
  ties: [],
  agrees: null,
  repeatedBouts: null,
  boutsWithoutTime: [],
  started: false,
};

export const TOURNAMENT_READS: Record<string, unknown> = {
  [TOURNAMENT]: TOURNAMENT_ROW,
  // The forfeit block of Match rules and Step 1 (ruling 70): the Tournament's own pin, None (the
  // Event's, else the built-in) and the wizard's default pick.
  [`${TOURNAMENT}/forfeit-rules`]: FORFEIT_RULES_READ,
  '/api/v1/events/ev1/forfeit-rules': FORFEIT_RULES_READ,
  '/api/v1/events/ev1/forfeit-rules?penaltyRulesetId=pr-1': FORFEIT_RULES_READ,
  [`${TOURNAMENT}/ruleset-drift`]: { drifted: true },
  [`${TOURNAMENT}/penalty-ruleset`]: {
    penalty_ruleset_entries: [
      { id: 'pe-1', ref_number: '1', short_name: 'Late', group_number: 1, sanctions: [] },
    ],
  },
  // One pool round, drawn by Generate Pools: the Format tab's rounds line (S2 part 2).
  [`${TOURNAMENT}/pool-rounds`]: [POOL_ROUND_ONE],
  [`${TOURNAMENT}/phase-venues`]: {
    pools: [{ round: 1, venue: { id: 'v-1' } }],
    swiss: { id: 'v-1' },
    bracket: { id: 'v-1' },
  },
  '/api/v1/events/ev1/venues': [
    { id: 'v-1', name: 'Hall A' },
    { id: 'v-2', name: 'Hall B' },
  ],
  '/api/v1/organizations/slug/org': { id: 'org-1' },
  '/api/v1/organizations/org-1/penalty-rulesets': [
    { id: 'pr-1', name: 'FFAMHE penalties', built_in: true },
    { id: 'pr-2', name: 'House rules' },
  ],
  '/api/v1/rulesets/for-event/ev1': [
    { code: 'TF_v1', version: '1.0.0', label: 'TF v1' },
    { code: 'Generic_PointsCap', version: '1.0.0', label: 'Points cap' },
  ],
  '/api/v1/weapons?active=true': [
    { id: 'w-1', slug: 'longsword', name: 'Longsword', active: true },
    { id: 'w-2', slug: 'sabre', name: 'Sabre', active: true },
  ],
  [`${RECAP}?locale=en`]: null,
  [`${RECAP}?locale=fr`]: null,
};

/**
 * A recap as its read and its saves answer it. A published one carries its publish time, as the
 * server sends it (0278): the tab offers Unpublish while a recap is public (ruling 889).
 */
export const recap = (status: 'draft' | 'published') => ({
  content: 'Anna won the final.',
  status,
  generatedAt: '2025-06-01T10:00:00.000Z',
  publishedAt: status === 'published' ? '2025-06-01T11:00:00.000Z' : null,
  model: null,
});

/** The three saves of the Recap tab, which the server takes on an archived Event. */
export const RECAP_TAKEN: Record<string, unknown> = {
  [`POST ${RECAP}/generate?locale=en`]: recap('draft'),
  [`POST ${RECAP}/publish?locale=en`]: recap('published'),
  [`POST ${RECAP}/unpublish?locale=en`]: recap('draft'),
};

/** Each tab, and the buttons it must still DRAW, closed, when its saves are refused. */
export const TABS: Array<[tab: string, closed: string[]]> = [
  ['tournament', ['Replace logo', 'Remove', 'Save changes']],
  ['match-rules', ['Save changes']],
  // No Swiss move: the Tournament is "Pools, then single elimination" (S3: hidden, as its pick).
  ['format', ['Save changes', 'Move pool matches now', 'Move bracket matches now']],
  ['scoring-pad', ['Save changes']],
  ['ruleset-values', ['Customise this format', 'Save changes']],
  ['locks', ['Save changes']],
];

/** The ruleset the Tournament is pinned to, as the ruleset select holds it. */
export const PINNED = 'TF_v1:1.0.0';

/** Every save the page sent, but the Recap's own three. */
export const refusedSaves = (page: OpenedPage) =>
  page.writes().filter((save) => !save.startsWith(`POST ${RECAP}/`));

/** The button that reads `label`: the first one, from the top of the page. */
export function button(label: string): HTMLButtonElement {
  const found = [...document.body.querySelectorAll('button')].find((b) => b.textContent === label);
  expect(found, `no "${label}" button`).toBeDefined();
  return found!;
}

/** Closed by its own attribute, or by a `fieldset` around it that is closed. */
export const isClosed = (control: Element | null) => control?.matches(':disabled') ?? false;

/** The page's one file picker. */
export const filePicker = () => document.body.querySelector('input[type="file"]');

/**
 * Taps each named button, and says yes to the dialog it opens. A closed button
 * does not hear the tap. The kit's own sweep leaves a wizard step by its Back
 * button before it reaches the buttons above it, so those are tapped by name.
 */
export async function press(page: OpenedPage, labels: string[]): Promise<void> {
  for (const label of labels) {
    await act(async () => button(label).click());
    await page.settle();
    const yes = [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')];
    await act(async () => yes.pop()?.click());
    await page.settle();
  }
}
