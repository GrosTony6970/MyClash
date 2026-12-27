'use client';

import { useState } from 'react';
import type { DisplayMatch } from '../types/match-events';
import type { PresentationShowProps } from '../types/presentation-slot';
import type { Translator } from '../types/translator';
import { roundLabel } from '../utils/round-label';
import { PresentationStage } from './PresentationStage';
import { drawnOf } from './sides';
import { advanceStep, NO_STEP } from './step-motion';
import { usePresentation } from './use-presentation';

/**
 * The referee presents the two Fighters or the two teams of a final (rulings 1824, 1827).
 * `TVScoreboard` mounts it for as long as the bout can be presented: with no step it draws nothing, and
 * reads what it will say.
 */
export function PresentationShow({
  match,
  step,
  live,
  mirror,
  names,
  connectionCue,
  apiBaseUrl,
  t,
}: PresentationShowProps) {
  const { answer, late, still } = usePresentation(apiBaseUrl, match, step);
  const [memory, setMemory] = useState(NO_STEP);
  const next = advanceStep(memory, { step, live, bout: match.id });
  if (next !== memory) setMemory(next);

  if (step === null) return null;
  return (
    <PresentationStage
      bout={match.id}
      step={step}
      motion={next.motion}
      from={next.from}
      drawn={drawnOf(match, names, answer, late === step)}
      textStill={still}
      title={titleOf(match, t)}
      mirror={mirror}
      connectionCue={connectionCue}
      t={t}
    />
  );
}

/** "Longsword Open · Final". The bout for third place has the final's round token, and its own name. */
export function titleOf(match: DisplayMatch, t: Translator): string {
  const round = match.bronzeBout
    ? t('common.bracket.bronzeMatch')
    : roundLabel(match.roundToken, t);
  return [match.tournament?.name, round].filter(Boolean).join(' · ');
}
