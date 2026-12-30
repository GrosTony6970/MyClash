/**
 * The rules a Tournament holds after its ruleset pair moves: the one owner for
 * the PATCH that swaps the pair before any result, the audited re-pin and its
 * preview.
 *
 * Operator ruling "A version move" (2026-10-17): a Tournament on TF_v1 1.0.0
 * with a cap of 7 that moves to 1.1.0 keeps its cap. A built-in's versions
 * differ in the end decision only and share their settings, so a move between
 * them keeps the stored settings. A club ruleset's version IS its content (a
 * new cap, a new formula), so a move to another of its versions takes that
 * version's settings, as a move to another code always did (ruling "Club
 * version", 2026-10-18). A caller's own patch, sent with the move, goes on top
 * of either. A stored row is fully parsed, so its keys win; the defaults fill
 * only what a stored row lacks (an empty or a legacy row), never a swap rule
 * its match format left out (`settingsAfterMove`). A club formula
 * stores only its own seed and the patch (ruling "Club move", 2026-10-20).
 *
 * The buttons follow the same rule (operator ruling "Draft switch",
 * 2026-10-19): a move that takes the new pair's settings also takes its buttons
 * and afterblow mode, seeded as a new Tournament's are; the display (side
 * colours, quick penalties) is the organiser's and stays. A built-in's other
 * version keeps them.
 */
import { parseMatchFormatConfig, type RulesetRegistry } from '@myclash/rulesets';
import type { TournamentScoringConfig } from '@myclash/types';
import type { SupabaseService } from '../supabase/supabase.service';
import { deepMergeJson } from '../../common/deep-merge';
import { scoringKindOf, type ScoringStructure } from '../ruleset-hash/scoring-structure';
import {
  buildSeededScoringConfig,
  isSystemRuleset,
  resolveRulesetConfigDefaults,
  resolveRulesetGrammar,
} from './ruleset-defaults';
import {
  inEngineWords,
  normalizeTournamentScoringConfig,
  validateTournamentRulesetConfig,
} from './tournament-config';
import { assertDuelsPlayable, assertSeriesHeld } from './duels-rule';
import { assertLevelChainsPlayable } from './level-rule';
import { assertRulesetOffers } from './ruleset-offers';
import { assertSwapRulePlayable, objectOr } from './swap-rule';
import type { EntrantKind } from './tournament-kind';

type Settings = Record<string, unknown>;

/** `settings` without its `key`: a copy, the key gone. */
function without(settings: Settings, key: string): Settings {
  const copy = { ...settings };
  delete copy[key];
  return copy;
}

/**
 * A stored match format as the engine parses it, its legacy keys folded into the modern ones. One
 * the engine refuses (a club seed is stored unchecked) is answered as stored: the sent keys then go
 * onto it and the normalize that follows decides, so a save that replaces the refused key repairs
 * the row, and any other save is refused in the engine's words.
 */
function engineFormatOr(stored: unknown): unknown {
  try {
    return parseMatchFormatConfig(stored);
  } catch {
    return stored;
  }
}

/**
 * The sent match format on top of `own`. A swap rule or a series of duels sent as null is removed,
 * never stored (call 6; slice 6, B11b): the merge writes a null through, which the schema refuses.
 */
function formatAfterPatch(own: unknown, sent: unknown): unknown {
  let merged = objectOr(deepMergeJson(own, sent));
  for (const key of ['teamSwap', 'teamDuels']) {
    if (objectOr(sent)[key] === null) merged = without(merged, key);
  }
  return merged;
}

/**
 * `base` with the caller's `patch` on top: the ONE merge of a settings write (a save, a create, a
 * move). The base's match format is normalized BEFORE the sent one goes on top, so a stored legacy
 * key (`firstToPoints`, which the normalizer prefers to `pointCap`) cannot beat the organiser's
 * new value; it is written parsed (`parseMatchFormatConfig`), every key as the organiser set it.
 * The direction a venues bout counts in is resolved at read, never stored: a countdown Tournament
 * that tries venues and goes back to points counts down again. Throws the engine's ZodError on a
 * refused format: run it under `inEngineWords`. Its series of duels is judged for every kind (slice
 * 6, call 20). On a team Tournament, the merged format's swap rule is judged too (rulings 1231,
 * 1286, 1288); never on an individual one, whose screens hide it.
 */
function mergedSettings(
  base: unknown,
  patch: Settings | undefined,
  entrant: EntrantKind,
): Settings {
  const stored = objectOr(base);
  const sent = patch ?? {};
  let settings = deepMergeJson(stored, without(sent, 'matchFormat')) as Settings;
  if (sent['matchFormat'] !== undefined) {
    const own = engineFormatOr(stored['matchFormat'] ?? {});
    const format = parseMatchFormatConfig(formatAfterPatch(own, sent['matchFormat']));
    assertDuelsPlayable(format, entrant);
    assertLevelChainsPlayable(format);
    if (entrant === 'team') assertSwapRulePlayable(format);
    settings = { ...settings, matchFormat: format };
  }
  return settings;
}

/**
 * The settings a Tournament stores after a save of its own ruleset's settings: what it stored with
 * what was sent on top, and nothing else (operator rulings 48, 49). No ruleset default is filled
 * in and no schema default written: a setting the Tournament lacks keeps playing the engine's
 * value. The parse runs over exactly what is written, so a refusal is a 400 in the engine's
 * words, and the write keeps only the keys the parse holds (a Generic ruleset has no win bonus).
 */
export function settingsOfSave(save: {
  code: string;
  stored: unknown;
  patch?: Settings;
  /** The kind in force, as written or stored: never a fail-to-default (call 8). */
  entrant: EntrantKind;
}): Settings {
  assertSeriesHeld(objectOr(save.stored)['matchFormat'], save.patch?.['matchFormat'], save.entrant);
  return inEngineWords(() => {
    const settings = mergedSettings(save.stored, save.patch, save.entrant);
    const parsed = validateTournamentRulesetConfig(save.code, settings);
    return Object.fromEntries(
      Object.keys(parsed).flatMap((key) => (key in settings ? [[key, settings[key]]] : [])),
    );
  });
}

/** `settingsOfSave` on a stored pair, refused when they hold what its ruleset does not offer. */
export async function offeredSettingsOfSave(
  deps: { supabase: SupabaseService; registry: RulesetRegistry },
  pair: { code: string; version: string },
  save: Omit<Parameters<typeof settingsOfSave>[0], 'code'>,
): Promise<Settings> {
  const settings = settingsOfSave({ ...save, code: pair.code });
  const { supabase, registry } = deps;
  const grammar = await resolveRulesetGrammar(supabase, registry, pair.code, pair.version);
  assertRulesetOffers(grammar, settings);
  return settings;
}

/**
 * The settings a Tournament stores when it starts on a pair or moves to one: `seed` (the pair's
 * settings, with what a move keeps) and the caller's patch on top. A coded engine (TF_v1, a fork,
 * a built-in) stores the full parse, as it always did. A club formula stores only what its seed
 * holds and the patch sends (operator ruling 53): the parse would fill TF_v1's own keys into a
 * ruleset that never had them. Create and every move ask it.
 */
export function settingsOfSeed(seeded: {
  code: string;
  kind: ScoringStructure['kind'];
  seed: unknown;
  patch?: Settings;
  entrant: EntrantKind;
}): Settings {
  if (seeded.kind === 'formula') {
    const { code, seed, patch, entrant } = seeded;
    return settingsOfSave({ code, stored: seed, patch, entrant });
  }
  return inEngineWords(() => {
    const settings = mergedSettings(seeded.seed, seeded.patch, seeded.entrant);
    return validateTournamentRulesetConfig(seeded.code, settings);
  });
}

export interface RulesetMove {
  fromCode: string;
  toCode: string;
  /** The target pair is a built-in (in the code registry). */
  builtIn: boolean;
  /** The settings stored on the Tournament before the move (null when none). */
  stored: unknown;
  /** The new pair's settings. */
  defaults: Record<string, unknown>;
}

/** Whether a move keeps what the Tournament stored: a built-in's other version. */
function keepsStored(move: Pick<RulesetMove, 'fromCode' | 'toCode' | 'builtIn'>): boolean {
  return move.builtIn && move.fromCode === move.toCode;
}

/**
 * Whether a move of a Tournament's pair keeps its match rules (`keepsStored`): the target is a
 * registered built-in version (any, not only the latest) of the same code. `nextOfMove` writes by
 * this rule; Claude's settings draft says it before the save (`EventsService.moveKeepsRules`).
 */
export function moveKeepsRules(
  registry: RulesetRegistry,
  move: Pick<MoveRequest, 'fromCode' | 'toCode' | 'toVersion'>,
): boolean {
  const builtIn = isSystemRuleset(registry, move.toCode, move.toVersion);
  return keepsStored({ ...move, builtIn });
}

/**
 * The settings a move starts from, before the caller's patch (`settingsOfSeed` puts it on). On a
 * built-in's other version the stored keys win and the defaults fill what the row lacks, except the
 * swap rule: its absence from a stored match format means "no rule" (call 3), so the defaults' rule
 * (a super admin's `tf_config`) never comes back onto a format that holds none. A row with no
 * match format (an empty or a legacy one) takes the defaults' rule.
 */
export function settingsAfterMove(move: RulesetMove): Record<string, unknown> {
  if (!keepsStored(move)) return move.defaults;
  const kept = deepMergeJson(move.defaults, move.stored) as Settings;
  const format: unknown = objectOr(move.stored)['matchFormat'];
  // No stored format object (`objectOr` answers a new one), or one holding a rule: the merge stands.
  if (objectOr(format) !== format || 'teamSwap' in objectOr(format)) return kept;
  return { ...kept, matchFormat: without(objectOr(kept['matchFormat']), 'teamSwap') };
}

/**
 * The stored scoring config with the buttons and afterblow mode of `seed` (the
 * new pair's, `buildSeededScoringConfig`) and the stored display, normalized as
 * every write stores it.
 */
export function seededScoringOfMove(
  stored: unknown,
  seed: Record<string, unknown>,
): TournamentScoringConfig {
  const own = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {};
  return normalizeTournamentScoringConfig({
    ...own,
    afterblowMode: seed['afterblowMode'],
    buttons: seed['buttons'],
  });
}

/** A move of a Tournament's pair, as a door asks for it. */
export interface MoveRequest {
  fromCode: string;
  toCode: string;
  toVersion: string;
  /** The Tournament's stored `ruleset_config` and `scoring_config_json`, raw. */
  storedSettings: unknown;
  storedScoring: unknown;
  /** Settings the caller sends with the move (the PATCH's `rulesetConfig`). */
  patch?: Record<string, unknown>;
  /** The Tournament's kind in force, as stored or as the PATCH switches it (call 8). */
  entrant: EntrantKind;
}

/** The rules after a move: the settings written, and the seeded scoring config or null when kept. */
export interface RulesAfterMove {
  rulesetConfig: Settings;
  seededScoring: TournamentScoringConfig | null;
}

/**
 * The settings and the scoring config a Tournament holds after `move`. The PATCH
 * switch, the re-pin and its preview all ask it, so the preview lists what the
 * re-pin writes. The target's settings and grammar are read at its version, as
 * the scorer reads it; the seed reads the targets of the pair's kind.
 */
export async function nextOfMove(
  deps: { supabase: SupabaseService; registry: RulesetRegistry },
  move: MoveRequest,
): Promise<RulesAfterMove> {
  const { supabase, registry } = deps;
  const builtIn = isSystemRuleset(registry, move.toCode, move.toVersion);
  const [defaults, kind, grammar] = await Promise.all([
    resolveRulesetConfigDefaults(supabase, move.toCode, move.toVersion),
    scoringKindOf(supabase, registry, move.toCode, move.toVersion),
    resolveRulesetGrammar(supabase, registry, move.toCode, move.toVersion),
  ]);
  const seed = settingsAfterMove({ ...move, builtIn, stored: move.storedSettings, defaults });
  const { toCode: code, patch, entrant } = move;
  const rulesetConfig = settingsOfSeed({ code, kind, seed, patch, entrant });
  assertRulesetOffers(grammar, rulesetConfig);
  if (keepsStored({ ...move, builtIn })) return { rulesetConfig, seededScoring: null };
  const seedScoring = buildSeededScoringConfig(grammar, rulesetConfig, { kind, builtIn });
  return { rulesetConfig, seededScoring: seededScoringOfMove(move.storedScoring, seedScoring) };
}

/** What a new Tournament on a pair is seeded with: its settings and its raw scoring config. */
export interface RulesSeed {
  config: Settings;
  scoring: Record<string, unknown>;
}

/**
 * The seed of a pair at `version`, read as a create reads it (`resolveRulesetConfigDefaults`, the
 * grammar, the kind): what a Tournament on it starts from (operator ruling 51).
 */
export async function rulesSeedOf(
  deps: { supabase: SupabaseService; registry: RulesetRegistry },
  code: string,
  version: string,
): Promise<RulesSeed> {
  const { supabase, registry } = deps;
  const [config, grammar, kind] = await Promise.all([
    resolveRulesetConfigDefaults(supabase, code, version),
    resolveRulesetGrammar(supabase, registry, code, version),
    scoringKindOf(supabase, registry, code, version),
  ]);
  const builtIn = isSystemRuleset(registry, code, version);
  return { config, scoring: buildSeededScoringConfig(grammar, config, { kind, builtIn }) };
}
