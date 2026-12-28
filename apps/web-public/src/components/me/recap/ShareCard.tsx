'use client';

import { useRef, type MouseEvent, type PointerEvent } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { Button, type Translator } from '@myclash/ui';
import {
  browserDoors,
  canSharePicture,
  sharePicture,
  type SharePictureOutcome,
} from '@/lib/picture/share-picture';
import { useSharePress } from '@/lib/use-share-press';

/** A failure stays longer: it must be read. A share and a closed window say nothing. */
const SHOWS_MS = { saved: 2000, failed: 6000 };

/** What the browser says of a card before the first one is drawn: the button keeps its word when they come. */
const anyCard = () => new File([''], 'card.png', { type: 'image/png' });

/**
 * The card that a press is about.
 *
 * The race: a press while the row still moves. The card is the one in view when the finger comes down, not when it
 * leaves. A press of a key has no such moment (`detail` is 0), and takes the card in view. So does a press that comes
 * after one that ended elsewhere: that one's card is forgotten.
 */
function useHeldCard(inView: () => number) {
  const held = useRef<number | null>(null);
  const forget = () => {
    held.current = null;
  };
  const take = (click: MouseEvent) => {
    const card = click.detail === 0 ? inView() : (held.current ?? inView());
    forget();
    return card;
  };
  const pressEvents = {
    onPointerDown: () => {
      held.current = inView();
    },
    onPointerCancel: forget,
    // A finger that lifts leaves the button too, just before its click: no button is down then.
    onPointerLeave: (event: PointerEvent) => {
      if (event.buttons !== 0) forget();
    },
  };
  return { take, pressEvents };
}

/**
 * The one button under the row: it sends the card in view, or saves it where the browser cannot share a file.
 * `files` is null while they are drawn.
 */
export function ShareCard({
  files,
  inView,
  say,
}: {
  files: File[] | null;
  inView: () => number;
  say: Translator;
}) {
  const { t } = useI18n();
  const { outcome, press } = useSharePress<SharePictureOutcome>(SHOWS_MS);
  const { take, pressEvents } = useHeldCard(inView);

  const share = (event: MouseEvent) => {
    const file = files?.[take(event)];
    if (file) void press(() => sharePicture(file, browserDoors()));
  };

  const said =
    outcome === 'saved'
      ? say('recap.page.saved')
      : outcome === 'failed'
        ? say('recap.page.saveFailed')
        : '';
  const action = canSharePicture(files?.[0] ?? anyCard(), browserDoors())
    ? t('publicApp.share.share')
    : say('recap.page.save');

  return (
    <>
      <Button
        type="button"
        size="lg"
        data-testid="share-card"
        disabled={files === null}
        {...pressEvents}
        onClick={share}
        className="mt-2 w-full sm:mt-0"
      >
        {said || action}
      </Button>
      <span role="status" data-testid="share-card-status" className="sr-only">
        {said}
      </span>
    </>
  );
}
