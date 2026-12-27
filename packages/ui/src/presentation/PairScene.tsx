import { Met, NameUnderPhoto, type FacingProps } from './facing';
import { Numbers } from './parts';
import type { DrawnSide } from './sides';
import { PAIR_DELAYS } from './timing';

const NUMBERS = {
  row: 'justify-center gap-[calc(var(--stage-unit)*1.6)]',
  figure: 'text-[1.4em]',
  tightFigure: 'text-[1.15em]',
  label: 'max-w-[7.5em] text-[0.6em]',
};

/** Step 3: both Fighters around the VS, each with the numbers. */
export function PairScene(props: FacingProps) {
  const { left, right, moves, t } = props;
  const column = (side: DrawnSide, place: string) => (
    <div
      className={`absolute top-[calc(var(--stage-unit)*35)] w-[calc(var(--stage-unit)*34)] text-center ${place}`}
    >
      <NameUnderPhoto side={side} twoLines={false} moves={moves} delays={PAIR_DELAYS} />
      <div className="mt-[calc(var(--stage-unit)*1.6)]">
        <Numbers
          numbers={side.numbers}
          moves={moves}
          delay={PAIR_DELAYS.number}
          look={NUMBERS}
          t={t}
        />
      </div>
    </div>
  );
  return (
    <>
      {column(left, 'left-[calc(var(--stage-unit)*2.5)]')}
      {column(right, 'right-[calc(var(--stage-unit)*2.5)]')}
      <div className="absolute left-[calc(var(--stage-unit)*37)] top-[calc(var(--stage-unit)*31)] w-[calc(var(--stage-unit)*26)]">
        <Met {...props} delay={PAIR_DELAYS.met} />
      </div>
    </>
  );
}
