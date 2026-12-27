import { useEffect, useState } from 'react';
import { wantsLessMotion } from '../motion/less-motion';
import type { Translator } from '../types/translator';
import { HERO_TYPE, isLongSchool, TITLE_TYPE, type NameSize } from './name-size';
import { Numbers, OwnText, Rise, School } from './parts';
import type { DrawnSide } from './sides';
import { SOLO_DELAYS } from './timing';

const NAME: Record<NameSize, string> = {
  hero: HERO_TYPE,
  title: TITLE_TYPE,
  name: 'text-[1.2em]',
};

const NUMBERS = {
  row: 'gap-[calc(var(--stage-unit)*2.4)]',
  figure: 'text-stage-figure',
  tightFigure: 'text-[1.6em]',
  label: 'max-w-[7.5em] text-[0.75em]',
};

/**
 * Is the text under the numbers? Its place is above them. The TV asks for it at the first press, so it
 * can come when the hall reads the numbers already: it then goes under them, and they do not move.
 */
function useTextUnder(hasText: boolean, hasNumbers: boolean, moves: boolean): boolean {
  const [numbersRead, setNumbersRead] = useState(false);
  useEffect(() => {
    if (!hasNumbers) return undefined;
    const invisible = moves && !wantsLessMotion() ? SOLO_DELAYS.number(0) : 0;
    const timer = setTimeout(() => setNumbersRead(true), invisible);
    return () => clearTimeout(timer);
  }, [hasNumbers, moves]);
  const [text, setText] = useState({ there: hasText, under: false });
  if (text.there === hasText) return text.under;
  const under = hasText && numbersRead;
  setText({ there: hasText, under });
  return under;
}

/** Under the numbers it rises at once: they are read already. */
function TextLine({ side, under, moves }: { side: DrawnSide; under: boolean; moves: boolean }) {
  return (
    <Rise
      moves={moves}
      delay={under ? 0 : SOLO_DELAYS.text}
      className="mt-[calc(var(--stage-unit)*2.4)]"
    >
      <OwnText side={side} />
    </Rise>
  );
}

/**
 * Steps 1 and 2: one Fighter has the whole screen. The words of the scene; the photo is
 * `PresentationStage`'s. Everything hangs from the top, so a text or a number that comes in late is
 * added under what is already read.
 */
export function SoloScene({
  side,
  photoOnLeft,
  moves,
  textMoves,
  t,
}: {
  side: DrawnSide;
  photoOnLeft: boolean;
  moves: boolean;
  textMoves: boolean;
  t: Translator;
}) {
  const under = useTextUnder(side.text !== null, side.numbers.length > 0, moves);
  const text = side.text && <TextLine side={side} under={under} moves={textMoves} />;
  return (
    <div
      className={`absolute top-[calc(var(--stage-unit)*10.5)] w-[calc(var(--stage-unit)*47)] ${photoOnLeft ? 'left-[calc(var(--stage-unit)*49)]' : 'left-[calc(var(--stage-unit)*6)]'}`}
    >
      <Rise moves={moves} delay={SOLO_DELAYS.name}>
        <p
          className={`break-words font-display font-black leading-[0.98] tracking-[-0.01em] ${NAME[side.size]}`}
        >
          {side.given && <span className="block">{side.given}</span>}
          {side.family && <span className="block">{side.family}</span>}
        </p>
      </Rise>
      {side.club && (
        <Rise moves={moves} delay={SOLO_DELAYS.school} className="mt-[calc(var(--stage-unit)*2.2)]">
          <School
            club={side.club}
            className={isLongSchool(side.club.name) ? 'text-[0.75em]' : ''}
          />
        </Rise>
      )}
      {!under && text}
      <div className="mt-[calc(var(--stage-unit)*3)]">
        <Numbers
          numbers={side.numbers}
          moves={moves}
          delay={SOLO_DELAYS.number}
          look={NUMBERS}
          t={t}
        />
      </div>
      {under && text}
    </div>
  );
}
