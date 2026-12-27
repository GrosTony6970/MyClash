import type { Translator } from '../types/translator';
import { isLongSchool, TITLE_TYPE, type NameSize } from './name-size';
import { Rise, School } from './parts';
import { shortNamesOf, type DrawnPresentation, type DrawnSide } from './sides';

/** What steps 3 and 4 share: the two Fighters under their photos, and the past meetings. */
export interface FacingProps {
  /** As the TV draws them: blue is on the left of a screen with swapped sides. */
  left: DrawnSide;
  right: DrawnSide;
  met: DrawnPresentation['met'];
  moves: boolean;
  t: Translator;
}

const NAME: Record<NameSize, string> = {
  hero: TITLE_TYPE,
  title: 'text-[1.2em]',
  name: 'text-[0.75em]',
};

/** The name and the school under a photo. `twoLines`: the first name has a line of its own. */
export function NameUnderPhoto({
  side,
  twoLines,
  moves,
  delays,
}: {
  side: DrawnSide;
  twoLines: boolean;
  moves: boolean;
  delays: { name: number; school: number };
}) {
  const lines = twoLines ? [side.given, side.family] : [`${side.given} ${side.family}`.trim()];
  return (
    <>
      <Rise moves={moves} delay={delays.name}>
        <p
          className={`text-balance break-words font-display font-black leading-none tracking-[-0.01em] ${NAME[side.size]}`}
        >
          {lines.filter(Boolean).map((line, at) => (
            <span key={at} className="block">
              {line}
            </span>
          ))}
        </p>
      </Rise>
      {side.club && (
        <Rise
          moves={moves}
          delay={delays.school}
          className="mt-[calc(var(--stage-unit)*1)] flex justify-center"
        >
          <School
            club={side.club}
            className={isLongSchool(side.club.name) ? 'text-[0.6em]' : 'text-[0.75em]'}
          />
        </Rise>
      )}
    </>
  );
}

/** "They have met 3 times", and who won. Two who never met have no such line. */
export function Met({ left, right, met, moves, delay, t }: FacingProps & { delay: number }) {
  if (!met) return null;
  const [nameA, nameB] = shortNamesOf(left, right);
  return (
    <Rise moves={moves} delay={delay}>
      <p className="break-words text-center text-[0.8em] font-semibold leading-snug text-stage-foreground/80">
        <span className="block">
          {met.times === 1
            ? t('tv.presentation.metOnce')
            : t('tv.presentation.met', { count: met.times })}
        </span>
        <span className="block tabular-nums">
          {t('tv.presentation.wins', {
            nameA,
            winsA: met[left.color],
            nameB,
            winsB: met[right.color],
          })}
        </span>
      </p>
    </Rise>
  );
}
