import { Met, NameUnderPhoto, type FacingProps } from './facing';
import { labelOf, Rise } from './parts';
import type { ComparisonLine } from './presentation-lines';
import type { DrawnSide } from './sides';
import { COMPARE_DELAYS } from './timing';

const FIGURE = 'whitespace-nowrap text-[1.6em] font-extrabold leading-none tabular-nums';

/** Step 4: the numbers face to face, line by line, between the two Fighters. */
export function CompareScene(props: FacingProps & { lines: ComparisonLine[] }) {
  const { left, right, lines, moves, t } = props;
  const column = (side: DrawnSide, place: string) => (
    <div
      className={`absolute top-[calc(var(--stage-unit)*34.2)] w-[calc(var(--stage-unit)*28)] text-center ${place}`}
    >
      <NameUnderPhoto side={side} twoLines moves={moves} delays={COMPARE_DELAYS} />
    </div>
  );
  return (
    <>
      {column(left, 'left-[calc(var(--stage-unit)*1.5)]')}
      {column(right, 'right-[calc(var(--stage-unit)*1.5)]')}
      <div className="absolute left-[calc(var(--stage-unit)*30.5)] top-[calc(var(--stage-unit)*21.5)] w-[calc(var(--stage-unit)*39)]">
        {lines.map((line, at) => (
          <Rise
            key={line.key}
            moves={moves}
            delay={COMPARE_DELAYS.line(at)}
            className="grid grid-cols-[1fr_calc(var(--stage-unit)*14)_1fr] items-center border-t border-stage-foreground/20 py-[calc(var(--stage-unit)*1.35)]"
          >
            <p className={`text-right ${FIGURE}`}>{line[left.color]}</p>
            <p className="px-[1em] text-center text-[0.65em] leading-tight text-stage-foreground/70">
              {labelOf(line.key, t)}
            </p>
            <p className={FIGURE}>{line[right.color]}</p>
          </Rise>
        ))}
        <div className="mt-[calc(var(--stage-unit)*0.8)]">
          <Met {...props} delay={COMPARE_DELAYS.met} />
        </div>
      </div>
    </>
  );
}
