import type { EndRefusedOnPad } from '../components/end-guard';
import { SURVIVOR_NOT_OVER, TIME_NOT_FINISHED, levelAtTime, type Translate } from './refusal-copy';

/**
 * Why the pad itself does not take "End match" (`endRefusedOnPad`): the words
 * the server's own refusal of that End has always had here. Survivor's own
 * refusal, no team out with time left or no time limit (rulings 1289, 1290),
 * has words of its own: never the level-board words of `time_not_finished`.
 */
export function endRefusalMessage(refusal: EndRefusedOnPad, t: Translate): string {
  if (refusal.reason === 'survivor_not_over') return t(SURVIVOR_NOT_OVER);
  if (refusal.reason === 'time_not_finished') return t(TIME_NOT_FINISHED);
  const step = refusal.step;
  return levelAtTime(
    t,
    step?.kind === 'extra_time' ? { remedy: 'extra_time', seconds: step.seconds } : null,
  );
}
