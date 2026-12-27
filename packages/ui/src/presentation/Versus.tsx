import type { PresentationStep } from '@myclash/types/presentation';
import type { Translator } from '../types/translator';

const VERSUS = {
  pair: 'top-[calc(var(--stage-unit)*15.5)] text-stage-vs',
  compare: 'top-[calc(var(--stage-unit)*9.2)] text-[calc(var(--stage-unit)*9.5)]',
};
const BLADE = {
  pair: 'top-[calc(var(--stage-unit)*22.4)]',
  compare: 'top-[calc(var(--stage-unit)*13.8)]',
};

/**
 * Two thin blades in the sides' colours cut in from the edges and meet, and the VS is struck where
 * they meet. From step 3 to step 4 the same three move up. Drawn under the photos, which stand before
 * the blades.
 */
export function Versus({
  scene,
  left,
  right,
  moves,
  from,
  t,
}: {
  scene: 'pair' | 'compare';
  /** The colours of the two sides, as this TV draws them. */
  left: string;
  right: string;
  moves: boolean;
  from: PresentationStep | null;
  t: Translator;
}) {
  const arrives = moves && (from ?? 0) < 3;
  const move = moves ? 'motion-present-travel' : '';
  const blade = `absolute h-[calc(var(--stage-unit)*0.35)] w-[calc(var(--stage-unit)*50)] ${BLADE[scene]} ${move}`;
  return (
    <>
      <div
        className={`left-0 ${blade} ${arrives ? 'motion-present-blade-left' : ''}`}
        style={{ background: `linear-gradient(to right, transparent, ${left})` }}
      />
      <div
        className={`right-0 ${blade} ${arrives ? 'motion-present-blade-right' : ''}`}
        style={{ background: `linear-gradient(to left, transparent, ${right})` }}
      />
      <p
        className={`absolute w-full text-center font-display font-black leading-none tracking-[-0.02em] ${VERSUS[scene]} ${move} ${arrives ? 'motion-present-strike' : ''}`}
      >
        {t('tv.presentation.versus')}
      </p>
    </>
  );
}
