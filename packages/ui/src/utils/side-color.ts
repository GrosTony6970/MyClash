/**
 * side-color.ts
 *
 * Centralised side-colour resolution for both the scoring app
 * (referee scoreboard) and the public TV display.
 *
 * Operators configure each tournament's "red" and "blue" fighter sides
 * to one of 11 colour tokens (white, black, grey, yellow, red, blue,
 * green, brown, pink, orange, purple) via the admin tournament
 * settings. The configured colour is stored at
 * `tournaments.scoring_config_json.display.sideColors.{red,blue}` and
 * surfaces in the scoring + public apps via the
 * `/api/v1/tournaments/:id/match-config` and `/matches/:id/display`
 * endpoints as `scoringConfig.display.sideColors.{red,blue}`.
 *
 * This module is the SINGLE source of truth for how a side colour
 * token maps to UI styles. Every consumer (ScoringPad, ScoringColumn,
 * ScoringCenterControls, the header subtitle, penalty card chips, the
 * next-match tile, TVScoreboard) must call `sideStyle(config, side)`
 * rather than hardcode `bg-red-*` / `bg-blue-*` Tailwind classes.
 */

import type { TournamentScoringConfig } from '@myclash/types';

export type SideColorToken =
  | 'white'
  | 'black'
  | 'grey'
  | 'yellow'
  | 'red'
  | 'blue'
  | 'green'
  | 'brown'
  | 'pink'
  | 'orange'
  | 'purple';

export interface SideColorStyle {
  /** Token name — useful for debugging and CSS variable hooks. */
  token: SideColorToken;
  /** Panel/background hex (also used for big score numerals + name text). */
  panel: string;
  /** Border hex (slightly lighter than panel). */
  border: string;
  /** Text colour on top of `panel` background (white or near-black). */
  text: string;
  /** Muted text colour for sub-labels on the panel. */
  muted: string;
  /**
   * Tailwind class string for buttons rendered ON a dark scoring
   * surface — handles bg + border + text + hover + active states.
   */
  buttonClasses: string;
}

// raw-color-exempt — this map IS the fighter-side palette. The classes here are
// the definition of each configurable token, not a styling choice made at a call
// site, so there is no semantic token to defer to. Everything else must reach
// these colours through `sideStyle`/`sideColorsFor` rather than restating them.
const STYLES: Record<SideColorToken, SideColorStyle> = {
  white: {
    token: 'white',
    panel: '#f8fafc',
    border: '#cbd5e1',
    text: '#0f172a',
    muted: '#475569',
    buttonClasses: 'bg-gray-700 border-gray-500 text-white hover:bg-gray-600 active:bg-gray-500',
  },
  black: {
    token: 'black',
    panel: '#020617',
    border: '#334155',
    text: '#f8fafc',
    muted: '#cbd5e1',
    buttonClasses: 'bg-gray-900 border-gray-700 text-gray-100 hover:bg-gray-800 active:bg-gray-700',
  },
  grey: {
    token: 'grey',
    panel: '#334155',
    border: '#64748b',
    text: '#f8fafc',
    muted: '#cbd5e1',
    buttonClasses:
      'bg-slate-700 border-slate-500 text-slate-100 hover:bg-slate-600 active:bg-slate-500',
  },
  yellow: {
    token: 'yellow',
    panel: '#713f12',
    border: '#ca8a04',
    text: '#fef9c3',
    muted: '#fde68a',
    buttonClasses:
      'bg-yellow-800 border-yellow-600 text-yellow-100 hover:bg-yellow-700 active:bg-yellow-600',
  },
  red: {
    token: 'red',
    panel: '#7f1d1d',
    border: '#dc2626',
    text: '#fee2e2',
    muted: '#fca5a5',
    buttonClasses: 'bg-red-900 border-red-600 text-red-100 hover:bg-red-800 active:bg-red-700',
  },
  blue: {
    token: 'blue',
    panel: '#1e3a8a',
    border: '#2563eb',
    text: '#dbeafe',
    muted: '#93c5fd',
    buttonClasses: 'bg-blue-900 border-blue-600 text-blue-100 hover:bg-blue-800 active:bg-blue-700',
  },
  green: {
    token: 'green',
    panel: '#14532d',
    border: '#16a34a',
    text: '#dcfce7',
    muted: '#86efac',
    buttonClasses:
      'bg-green-800 border-green-600 text-green-100 hover:bg-green-700 active:bg-green-600',
  },
  brown: {
    token: 'brown',
    panel: '#422006',
    border: '#92400e',
    text: '#ffedd5',
    muted: '#fdba74',
    buttonClasses:
      'bg-amber-900 border-amber-700 text-amber-100 hover:bg-amber-800 active:bg-amber-700',
  },
  pink: {
    token: 'pink',
    panel: '#831843',
    border: '#db2777',
    text: '#fce7f3',
    muted: '#f9a8d4',
    buttonClasses: 'bg-pink-800 border-pink-600 text-pink-100 hover:bg-pink-700 active:bg-pink-600',
  },
  orange: {
    token: 'orange',
    panel: '#7c2d12',
    border: '#ea580c',
    text: '#ffedd5',
    muted: '#fdba74',
    buttonClasses:
      'bg-orange-800 border-orange-600 text-orange-100 hover:bg-orange-700 active:bg-orange-600',
  },
  purple: {
    token: 'purple',
    panel: '#581c87',
    border: '#9333ea',
    text: '#f3e8ff',
    muted: '#d8b4fe',
    buttonClasses:
      'bg-purple-800 border-purple-600 text-purple-100 hover:bg-purple-700 active:bg-purple-600',
  },
};

/**
 * Resolve the configured colour for the given side ('red' or 'blue').
 * Falls back to the side's own token (so a red fighter without any
 * configuration still renders red) if the config is missing or
 * malformed. The fallback matches today's behaviour on first paint
 * before the match-config endpoint resolves.
 *
 * A token outside the palette falls back the same way rather than
 * returning `undefined`: `scoring_config_json` is free-form JSONB, so a
 * hand-edited row or an older client can put anything in `sideColors`,
 * and every caller reads `.border`/`.panel` off the result unguarded.
 */
export function sideStyle(
  config: TournamentScoringConfig | null | undefined,
  side: 'red' | 'blue',
): SideColorStyle {
  const configuredToken = config?.display?.sideColors?.[side] as SideColorToken | undefined;
  if (configuredToken && configuredToken in STYLES) return STYLES[configuredToken];
  return STYLES[side];
}

/**
 * Resolve any colour token directly (no per-side config lookup).
 * Used for penalty card chips and direct-card buttons where the
 * ruleset specifies the colour directly rather than via a side.
 */
export function styleForToken(token: SideColorToken | string): SideColorStyle {
  return STYLES[(token as SideColorToken) in STYLES ? (token as SideColorToken) : 'grey'];
}

/** WCAG relative luminance (0..1) of a `#rrggbb` hex. */
function relativeLuminance(hex: string): number {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  if (!m) return 0.5; // unknown format → treat as mid so we don't over-clamp
  const channel = (h: string) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const r = channel(m[1]!);
  const g = channel(m[2]!);
  const b = channel(m[3]!);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Clamp a side colour so it stays legible against a known surface.
 * The configured side palette includes near-black ('black' → #334155)
 * and near-white ('white' → #cbd5e1) tokens; rendered verbatim, the
 * black token vanishes as a score on the dark stage and the white
 * token vanishes as a name on the white header strip. Those two take a
 * fixed fallback.
 *
 * On light, a mid tone is darkened, keeping its hue, until it reads as
 * text on the light page (4.5:1 on #fafaf9, the darker of the two light
 * surfaces). Yellow, green, pink and orange passed through unchanged at
 * 2.8:1 to 4.3:1 until 2026-11-17 (known-deviations D30). A colour that
 * already reads — red, blue, purple, brown, grey, black — is returned
 * as it is.
 *
 * On dark, a mid tone is lightened, keeping its hue, until it shows at
 * 3:1 on the dark page (#0f172a; the projector stage is darker still).
 * 3:1, not 4.5: on dark the side colour is the stage's score, initials
 * ring and timeline dots — large or non-text. Only brown was under it,
 * 2.84:1 on the stage (D36); the default corners are returned as they are.
 *
 * `text: 'small'` is for small text on dark, as the TV's team lines at
 * `text-stage-club` (large only on a 1920 px screen): it lightens the same
 * way until 4.5:1 on the dark page, so the default red and blue move too
 * (4.17:1 and 3.90:1 on the stage as they are, D36). On light every colour
 * is already darkened to text's 4.5:1, so it changes nothing there.
 */
export function legibleOn(
  hex: string,
  bg: 'dark' | 'light',
  text: 'large' | 'small' = 'large',
): string {
  const lum = relativeLuminance(hex);
  if (bg === 'dark' && lum < 0.08) return '#e2e8f0'; // too dark on dark → light slate
  if (bg === 'light' && lum > 0.6) return '#1f2937'; // too light on light → dark slate
  if (bg === 'light') return darkenUntilReadable(hex);
  return lightenUntilVisible(hex, text === 'small' ? 4.5 : 3);
}

/** Relative luminance of #fafaf9, the light page. */
const LIGHT_PAGE_LUM = relativeLuminance('#fafaf9');

/** Relative luminance of #0f172a, the dark page. */
const DARK_PAGE_LUM = relativeLuminance('#0f172a');

/** Mix a hex toward white in small steps until it is `ratio`:1 on the dark page. */
function lightenUntilVisible(hex: string, ratio: number): string {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  if (!m) return hex;
  const rgb = [m[1]!, m[2]!, m[3]!].map((h) => parseInt(h, 16));
  const toHex = (t: number) =>
    '#' +
    rgb
      .map((c) =>
        Math.round(c + (255 - c) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
  for (let t = 0; t < 1; t += 0.02) {
    const candidate = toHex(t);
    if ((relativeLuminance(candidate) + 0.05) / (DARK_PAGE_LUM + 0.05) >= ratio) {
      return t === 0 ? hex : candidate;
    }
  }
  return '#ffffff';
}

/** Scale a hex toward black in small steps until it is 4.5:1 on the light page. */
function darkenUntilReadable(hex: string): string {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  if (!m) return hex;
  const rgb = [m[1]!, m[2]!, m[3]!].map((h) => parseInt(h, 16));
  const toHex = (k: number) =>
    '#' +
    rgb
      .map((c) =>
        Math.round(c * k)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
  for (let k = 1; k > 0; k -= 0.02) {
    const candidate = toHex(k);
    if ((LIGHT_PAGE_LUM + 0.05) / (relativeLuminance(candidate) + 0.05) >= 4.5) {
      return k === 1 ? hex : candidate;
    }
  }
  return '#000000';
}

/**
 * Ink for text on a fill of ANY hex — a colour an organiser typed, which no table can pair.
 *
 * Returns white or black, whichever has the higher WCAG contrast on that fill. The lower bound is
 * 4.58:1, reached where the two cross; black rather than slate-900 is what keeps it above 4.5.
 */
export function inkOnHex(hex: string): '#ffffff' | '#000000' {
  const fill = relativeLuminance(hex) + 0.05;
  return 1.05 / fill >= fill / 0.05 ? '#ffffff' : '#000000';
}

/**
 * Ink for an OUTLINE control — one painted in a fighter's colour but with no
 * fill behind it (the pad's afterblow buttons).
 *
 * `SideColorStyle.text` is the ink for the FILLED pairing: it sits on `panel`,
 * so it is deliberately near-white (#fee2e2 for red) and is only legible over
 * that dark fill. An outline control has no fill, so the ink lands on the page
 * instead. On a dark surface the near-white still reads — measured 14.6:1 — but
 * on a light one it collapses to 1.17:1, which is invisible.
 *
 * Hence: keep the established `text` ink on dark (the scoring pad's default
 * look is unchanged, to the byte), and fall back to the side colour itself —
 * clamped by `legibleOn` — when the control paints on light.
 */
export function outlineInkOn(style: SideColorStyle, surface: 'dark' | 'light'): string {
  return surface === 'dark' ? style.text : legibleOn(style.border, 'light');
}

/**
 * Both sides' colours at once, already clamped for the surface they paint on.
 *
 * The pairing every scoreboard-shaped surface wants: two fighters, the
 * organiser's configured colours, legible against this background. Having it
 * here rather than inline at each call site is what stops a surface quietly
 * reaching for a red/blue constant — `packages/ui` has no lint rule against a
 * hardcoded hex, so this function (and its tests) is the guard.
 */
export function sideColorsFor(
  config: TournamentScoringConfig | null | undefined,
  surface: 'dark' | 'light',
): { red: string; blue: string } {
  return {
    red: legibleOn(sideStyle(config, 'red').border, surface),
    blue: legibleOn(sideStyle(config, 'blue').border, surface),
  };
}

/**
 * The same pairing as `sideColorsFor`, for payloads that carry the two colour
 * TOKENS rather than a whole scoring config — the schedule and referee-stats
 * endpoints send `{ red, blue }` and nothing else.
 *
 * Delegating rather than re-deriving is the point: a second copy of
 * "token → hex → clamp" is how a second scoreboard ended up with a hex map that
 * disagreed with this one.
 */
export function sideColorsForTokens(
  tokens: { red: string; blue: string } | null | undefined,
  surface: 'dark' | 'light',
): { red: string; blue: string } {
  return sideColorsFor(
    tokens ? ({ display: { sideColors: tokens } } as TournamentScoringConfig) : null,
    surface,
  );
}
