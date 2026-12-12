/**
 * View-model for the pad's SAMPLE: resolve each side-colour token to its shared
 * scoreboard style (`sideStyle`) and keep only the VISIBLE scoring buttons, as
 * the pad does. Pure — no React, no I/O — so it's unit-testable and the preview
 * renders straight from form state.
 */
import { sideStyle, type SideColorStyle } from '@myclash/ui';
import { DEFAULT_SCORING_CONFIG, type TournamentSideColor } from '@myclash/types';
import type { AfterblowButton, CleanButton } from './display-form';

export interface DisplayPreviewInput {
  sideColors: { red: string; blue: string };
  buttons: { clean: CleanButton[]; afterblow: AfterblowButton[] };
}

export interface DisplayPreviewModel {
  red: SideColorStyle;
  blue: SideColorStyle;
  cleanButtons: CleanButton[];
  afterblowButtons: AfterblowButton[];
}

export function displayPreviewModel(input: DisplayPreviewInput): DisplayPreviewModel {
  const config = {
    ...DEFAULT_SCORING_CONFIG,
    display: {
      ...DEFAULT_SCORING_CONFIG.display,
      sideColors: input.sideColors as { red: TournamentSideColor; blue: TournamentSideColor },
    },
  };
  return {
    red: sideStyle(config, 'red'),
    blue: sideStyle(config, 'blue'),
    cleanButtons: input.buttons.clean.filter((b) => b.visible),
    // The buttons that exist, whatever the ruleset: the pad shows the same list
    // (`ScoringColumn`), and a ruleset without afterblow simply has none.
    afterblowButtons: input.buttons.afterblow.filter((b) => b.visible),
  };
}
