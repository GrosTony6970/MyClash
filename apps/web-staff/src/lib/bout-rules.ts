/**
 * The rules and the display the bout screen scores with, from its two sources.
 *
 * The bout's OWN rules (its buttons, its afterblow mode, its format: the copy of its rules it
 * started under) ride on the bout read (`PadBoutRules`, ruling K). The DISPLAY — side colours and
 * quick penalties — is its Tournament's, read from `/match-config` (ruled: display stays on the
 * Tournament). So the screen takes the rules from the bout and the display from the Tournament.
 *
 * A bout read with no rules (kept before they were sent, or a server fault) takes the
 * Tournament's rules as this tablet last read them (ruling J, "last seen"). Neither source: the
 * defaults, as before.
 *
 * `stale` drives the "not confirmed" notice: the rules are not the bout's own, or the display did
 * not come from the server just now. It is false while `/match-config` is still being asked
 * (`undefined`): a notice that flashes on every open says nothing.
 */
import {
  buttonsInForce,
  DEFAULT_MATCH_FORMAT_CONFIG,
  DEFAULT_SCORING_CONFIG,
  type MatchFormatConfig,
  type TournamentScoringConfig,
} from '@myclash/types';
import type { ForfeitAsks } from '@myclash/types/forfeit-rules';
import type { PadBoutRules } from './bout-read';

/** The Tournament's `/match-config` as the screen holds it. */
export interface HeldMatchConfig {
  scoringConfig: TournamentScoringConfig;
  matchFormat: MatchFormatConfig;
  /** Which forfeit reasons ask "can the Fighter continue?" (ruling 76). Absent off an older
   *  tablet copy; null when the server could not read the rules. */
  forfeitAsks?: ForfeitAsks | null;
  /** Read from the server just now, not off the tablet. */
  fresh: boolean;
}

export interface RulesOnPad {
  scoringConfig: TournamentScoringConfig;
  matchFormat: MatchFormatConfig;
  stale: boolean;
}

/**
 * The screen's `/match-config` as `rulesOnPad` takes it. A bout naming no Tournament has none to
 * ask: settled with nothing, or the screen would wait forever on the defaults and never say so.
 * A config already held stays when a later read of the bout loses its summary (and with it the
 * Tournament's id): the side colours must not turn to the defaults mid-bout.
 */
export function settledConfig(
  tournamentId: string | null | undefined,
  config: HeldMatchConfig | null | undefined,
): HeldMatchConfig | null | undefined {
  return !tournamentId && config === undefined ? null : config;
}

/**
 * The forfeit questions the pad goes by (ruling 76): `undefined` while asked. Null when it holds
 * no answer read from the server just now: none was given, an older tablet copy lacks it, or the
 * copy came off the tablet, where a rule changed since would go unseen. The forfeit then asks,
 * and says the rules are not confirmed.
 */
export function forfeitAsksOnPad(
  config: HeldMatchConfig | null | undefined,
): ForfeitAsks | null | undefined {
  if (config === undefined) return undefined;
  return config?.fresh ? (config.forfeitAsks ?? null) : null;
}

/**
 * @param config `undefined` while asked; `null` when settled with nothing (never read, or a bout
 *   naming no Tournament); else the answer.
 */
export function rulesOnPad(
  rules: PadBoutRules | undefined,
  config: HeldMatchConfig | null | undefined,
): RulesOnPad {
  const stale = config !== undefined && (!rules || config === null || !config.fresh);
  const tournament = config ?? null;
  if (!rules) {
    // The pad reads a series of duels from the bout's own copy only (slice 6, call 42): a bout
    // started before duels were turned on does not follow the Tournament's settings of now.
    const { teamDuels: _duels, ...format } = tournament?.matchFormat ?? DEFAULT_MATCH_FORMAT_CONFIG;
    const matchFormat = wholeFormat(format);
    return {
      scoringConfig: inForce(tournament?.scoringConfig ?? DEFAULT_SCORING_CONFIG, matchFormat),
      matchFormat,
      stale,
    };
  }
  const display = tournament?.scoringConfig ?? DEFAULT_SCORING_CONFIG;
  const matchFormat = wholeFormat(rules.matchFormat);
  return {
    scoringConfig: inForce(
      { ...display, afterblowMode: rules.afterblowMode, buttons: rules.buttons },
      matchFormat,
    ),
    matchFormat,
    stale,
  };
}

/** The keys venues scoring added to the format: a copy kept before it holds none of them. */
type VenuesKeys = 'scoringUnit' | 'venuesPerRound' | 'stopWhenDecided';

/**
 * A format as every reader on the pad takes it: whole. A copy the tablet kept before venues
 * scoring (the bout's own rules, or its Tournament's `/match-config`) lacks the venues keys; each
 * is filled from the default, so the copy scores as points, as it did, and never reads a venue
 * count of `undefined`.
 */
function wholeFormat(
  format: Omit<MatchFormatConfig, VenuesKeys> & Partial<Pick<MatchFormatConfig, VenuesKeys>>,
): MatchFormatConfig {
  return {
    ...format,
    scoringUnit: format.scoringUnit ?? DEFAULT_MATCH_FORMAT_CONFIG.scoringUnit,
    venuesPerRound: format.venuesPerRound ?? DEFAULT_MATCH_FORMAT_CONFIG.venuesPerRound,
    stopWhenDecided: format.stopWhenDecided ?? DEFAULT_MATCH_FORMAT_CONFIG.stopWhenDecided,
  };
}

/**
 * The config with the buttons its format scores with (`buttonsInForce`): one `+1` per side in a
 * venues bout. This is the one place the pad gets its buttons, so the stored ones are never
 * re-seeded for venues. In points mode the config itself, the same object.
 */
function inForce(
  scoringConfig: TournamentScoringConfig,
  matchFormat: MatchFormatConfig,
): TournamentScoringConfig {
  const buttons = buttonsInForce(scoringConfig.buttons, matchFormat.scoringUnit);
  return buttons === scoringConfig.buttons ? scoringConfig : { ...scoringConfig, buttons };
}
