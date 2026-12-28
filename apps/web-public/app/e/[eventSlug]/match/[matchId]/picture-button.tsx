'use client';

import { useSyncExternalStore } from 'react';
import { Button, type Translator } from '@myclash/ui';
import type { CardFace } from '@/lib/picture/card-face';
import {
  browserDoors,
  SAYS_FOR_MS,
  sharePicture,
  sharesPictures,
  type SharePictureOutcome,
} from '@/lib/picture/share-picture';
import { useSharePress } from '@/lib/use-share-press';
import { useBoutPicture } from './use-bout-picture';

const nothingToWatch = () => () => undefined;
const onTheServer = () => null;

/**
 * Sends the picture of the bout, or saves it where the browser cannot share a file (rulings 1952, 1953).
 *
 * The server draws this page first, and does not know which of the two the browser does. So the button is not
 * seen until the page is awake in the browser (its place is kept), and then it says one word and keeps it.
 * It goes away when the picture cannot be made.
 */
export function PictureButton({
  face,
  playing,
  away,
  say,
}: {
  face: CardFace;
  /** The replay plays: nothing is drawn meanwhile. */
  playing: boolean;
  /** Another button stands in this one's place. */
  away: boolean;
  say: Translator;
}) {
  const { place, file } = useBoutPicture(face, playing);
  const shares = useSyncExternalStore(nothingToWatch, sharesPictures, onTheServer);
  const { outcome, press } = useSharePress<SharePictureOutcome>(SAYS_FOR_MS);
  if (file === null) return null;

  const said =
    outcome === 'saved'
      ? say('replay.pictureSaved')
      : outcome === 'failed'
        ? say('replay.pictureNotSaved')
        : '';
  const action = say(shares === false ? 'replay.savePicture' : 'replay.sharePicture');
  return (
    <>
      <Button
        ref={place}
        type="button"
        variant="outline"
        data-testid="share-picture"
        disabled={!file}
        onClick={() => file && void press(() => sharePicture(file, browserDoors()))}
        className={away || shares === null ? 'invisible min-h-11' : 'min-h-11'}
      >
        {said || action}
      </Button>
      <span role="status" className="sr-only">
        {said}
      </span>
    </>
  );
}
