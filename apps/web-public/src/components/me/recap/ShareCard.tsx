'use client';

import { useRef, type MouseEvent } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { Button, type Translator } from '@myclash/ui';
import {
  browserDoors,
  canSharePicture,
  sharePicture,
  type SharePictureOutcome,
} from '@/lib/recap/share-picture';
import { useSharePress } from '@/lib/use-share-press';

/** A failure stays longer: it must be read. A share and a closed window say nothing. */
const SHOWS_MS = { saved: 2000, failed: 6000 };

/** What the browser says of a card before the first one is drawn: the button keeps its word when they come. */
const anyCard = () => new File([''], 'card.png', { type: 'image/png' });

/**
 * The one button under the row: it sends the card in view, or saves it where the browser cannot share a file.
 * `files` is null while they are drawn.
 *
 * The race: a press while the row still moves. The card is the one in view when the finger comes down, not when it
 * leaves. A press of a key has no such moment (`detail` is 0), and takes the card in view.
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
  const held = useRef<number | null>(null);

  const share = (event: MouseEvent) => {
    const at = event.detail === 0 ? inView() : (held.current ?? inView());
    const file = files?.[at];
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
        onPointerDown={() => (held.current = inView())}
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
