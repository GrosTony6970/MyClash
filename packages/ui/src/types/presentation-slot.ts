/**
 * The presentation of the two Fighters or the two teams, as `TVScoreboard` mounts it (rulings 1824 and
 * 1827). Types only: the
 * scenes live in the subpath `@myclash/ui/presentation` (`PresentationShow`), which the root barrel
 * never reaches, and each screen hands them to the scoreboard as a prop, as it does the team lines.
 */
import type * as React from 'react';
import type { PresentationStep } from '@myclash/types/presentation';
import type { LiveDisplayMatch } from '../hooks/on-piste-memory';
import type { Translator } from './translator';

export interface PresentationShowProps {
  match: LiveDisplayMatch;
  /** The step to draw, or null: the component reads ahead and draws nothing. */
  step: PresentationStep | null;
  /** The TV was already showing something else: step 1 may move. False after a load or a gap. */
  live: boolean;
  /** Blue on the left. Red is presented first all the same (ruling 1832). */
  mirror: boolean;
  /** Each side's name as the scoreboard says it, for as long as the presentation's read is out. */
  names: { red: string; blue: string };
  /** The scoreboard's own chip, on the scoreboard's own terms. */
  connectionCue: React.ReactNode;
  apiBaseUrl: string;
  t: Translator;
}

/** The presentation's component; null on a screen that draws none (a test). */
export type PresentationShowSlot = React.ComponentType<PresentationShowProps>;
