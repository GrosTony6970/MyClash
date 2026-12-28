'use client';

import { useMemo } from 'react';
import { recap as en } from '@myclash/i18n/messages/en/recap';
import { recap as fr } from '@myclash/i18n/messages/fr/recap';
import { createTranslator } from '@myclash/i18n/runtime';
import { useI18n } from '@myclash/next-i18n/client';
import type { RecapAnswer } from '@myclash/types/recap';
import { Button, type Translator } from '@myclash/ui';
import type { CardFace } from '@/lib/picture/card-face';
import { groundColourOf } from '@/lib/picture/card-picture';
import { CARD_HEIGHT, CARD_WIDTH } from '@/lib/picture/draw-card';
import { facesOf } from '@/lib/recap/card-face';
import { ReadFailed } from '../ReadFailed';
import { ShareCard } from './ShareCard';
import { useCardRow } from './use-card-row';
import { usePictures } from './use-pictures';

/** This route alone loads them: they are not in the words of every page. */
const WORDS = { en, fr };

/** The cards of a recap as pictures, one row of them, and the button that sends the one in view. */
export function RecapCards({ answer }: { answer: Extract<RecapAnswer, { ready: true }> }) {
  const { t, locale } = useI18n();
  const say = useMemo(() => createTranslator({ recap: WORDS[locale] }), [locale]);
  const faces = useMemo(() => facesOf(answer, say, t, locale), [answer, say, t, locale]);
  const { pictures, drawAgain } = usePictures(faces, answer.person);

  if (pictures && 'failed' in pictures) {
    // The browser never asks twice for a font file that it was refused in this page.
    const retry = pictures.failed === 'fonts' ? () => window.location.reload() : drawAgain;
    return <ReadFailed title={say('recap.page.failed')} onRetry={retry} />;
  }
  return (
    <CardRow
      faces={faces}
      files={pictures?.files ?? null}
      urls={pictures?.urls ?? null}
      say={say}
    />
  );
}

function CardRow({
  faces,
  files,
  urls,
  say,
}: {
  faces: CardFace[];
  files: File[] | null;
  urls: string[] | null;
  say: Translator;
}) {
  const { row, at, inView, go, rowEvents, onKeyDown } = useCardRow();
  return (
    <div aria-busy={urls === null} onKeyDown={onKeyDown}>
      <ul
        ref={row}
        tabIndex={0}
        aria-label={say('recap.page.row')}
        {...rowEvents}
        // The first and the last card can stand in the middle too, where the row is wider than a card.
        className="relative flex snap-x snap-mandatory gap-4 overflow-x-auto px-[max(0px,calc(50%-14rem))] [scrollbar-width:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-text motion-safe:scroll-smooth"
      >
        {faces.map((face, place) => (
          <li
            key={place}
            className="aspect-[4/5] w-[min(100%,28rem)] shrink-0 snap-center border border-border"
            style={{ backgroundColor: groundColourOf(face) }}
          >
            {urls?.[place] && (
              // eslint-disable-next-line @next/next/no-img-element -- a picture made on this phone
              <img src={urls[place]} alt={face.alt} width={CARD_WIDTH} height={CARD_HEIGHT} />
            )}
          </li>
        ))}
      </ul>
      {/* As wide as a card. From the `sm` width up it is one line, so that Share stands on the first screen. */}
      <div className="mx-auto mt-2 max-w-[28rem] sm:flex sm:items-center sm:gap-4">
        <Places at={at} count={faces.length} go={go} say={say} />
        <ShareCard files={files} inView={inView} say={say} />
      </div>
    </div>
  );
}

/** Which card is in view, and from the `sm` width up a button on each side of it. */
function Places({
  at,
  count,
  go,
  say,
}: {
  at: number;
  count: number;
  go: (step: number) => void;
  say: Translator;
}) {
  return (
    <div className="flex shrink-0 items-center justify-center gap-4">
      <StepButton label={say('recap.page.previous')} end={at === 0} onStep={() => go(-1)}>
        <path d="M15 6l-6 6 6 6" />
      </StepButton>
      <div aria-hidden="true" className="flex gap-2">
        {Array.from({ length: count }, (_, place) => (
          <span
            key={place}
            className={`h-2 w-2 rounded-full border ${place === at ? 'border-foreground bg-foreground' : 'border-muted'}`}
          />
        ))}
      </div>
      <span role="status" data-testid="card-position" className="sr-only">
        {say('recap.page.position', { at: at + 1, count })}
      </span>
      <StepButton label={say('recap.page.next')} end={at === count - 1} onStep={() => go(1)}>
        <path d="M9 6l6 6-6 6" />
      </StepButton>
    </div>
  );
}

/** At the end of the row it stays a button and does nothing: a disabled one would lose the keyboard. */
function StepButton({
  label,
  end,
  onStep,
  children,
}: {
  label: string;
  end: boolean;
  onStep: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      aria-label={label}
      aria-disabled={end}
      onClick={onStep}
      className="min-h-11 min-w-11 aria-disabled:opacity-40 max-sm:hidden"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="h-4 w-4"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
      >
        {children}
      </svg>
    </Button>
  );
}
