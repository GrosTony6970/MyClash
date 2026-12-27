import { TeamChip } from '../components/team-chip';
import type { Translator } from '../types/translator';
import { isLongSchool, TITLE_TYPE, type NameSize } from './name-size';
import { labelOf, Rise, School } from './parts';
import type { ComparisonLine } from './presentation-lines';
import { shortNamesOf, type DrawnPresentation, type DrawnSide } from './sides';

/** What steps 3 and 4 share: the two sides under their photos, and the past meetings. */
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

/**
 * The name and the school under a photo. `twoLines`: the first name has a line of its own. `types`: of a
 * name, by its size, in a column narrower than a Fighter's.
 */
export function NameUnderPhoto({
  side,
  twoLines,
  moves,
  delays,
  types = NAME,
}: {
  side: DrawnSide;
  twoLines: boolean;
  moves: boolean;
  delays: { name: number; school: number };
  types?: Record<NameSize, string>;
}) {
  const lines = twoLines ? [side.given, side.family] : [`${side.given} ${side.family}`.trim()];
  return (
    <>
      <Rise moves={moves} delay={delays.name}>
        <p
          className={`text-balance break-words font-display font-black leading-none tracking-[-0.01em] ${types[side.size]}`}
        >
          {lines.filter(Boolean).map((line, at) => (
            <span key={at} className="block">
              {at === 0 && <TeamChip colour={side.colour} dark />}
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

const FIGURE = 'whitespace-nowrap text-[1.6em] font-extrabold leading-none tabular-nums';

/** One number of the comparison, face to face over its label. */
export function ComparisonRow({
  line,
  left,
  right,
  moves,
  delay,
  t,
}: Omit<FacingProps, 'met'> & { line: ComparisonLine; delay: number }) {
  return (
    <Rise
      moves={moves}
      delay={delay}
      className="grid grid-cols-[1fr_calc(var(--stage-unit)*14)_1fr] items-center border-t border-stage-foreground/20 py-[calc(var(--stage-unit)*1.35)]"
    >
      <p className={`text-right ${FIGURE}`}>{line[left.color]}</p>
      <p className="px-[1em] text-center text-[0.65em] leading-tight text-stage-foreground/70">
        {labelOf(line.key, t)}
      </p>
      <p className={FIGURE}>{line[right.color]}</p>
    </Rise>
  );
}

/** "They have met 3 times", and who won. Two who never met have no such line. */
export function Met({ left, right, met, moves, delay, t }: FacingProps & { delay: number }) {
  if (!met) return null;
  const [nameA, nameB] = shortNamesOf(left, right);
  // Two teams with the longest names would take more lines than there are.
  const type = nameA.length + nameB.length > 100 ? 'text-[0.6em]' : 'text-[0.8em]';
  return (
    <Rise moves={moves} delay={delay}>
      <p
        className={`break-words text-center ${type} font-semibold leading-snug text-stage-foreground/80`}
      >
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
