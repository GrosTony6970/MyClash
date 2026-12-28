'use client';

import { useEffect, useRef, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import type { CardFace } from '@/lib/picture/card-face';

/** What a face says, as one text: it holds the content and the language, so another one asks for another file. */
type FaceKey = string;

/**
 * The tools that draw, and their fonts, are asked for with the first picture and not before. Null: it cannot be made,
 * and that is reported already.
 */
async function fileOf(face: FaceKey, signal: AbortSignal): Promise<File | null> {
  const { makePictures } = await import('@/lib/picture/card-picture');
  signal.throwIfAborted();
  const order = { faces: [JSON.parse(face) as CardFace], nameOf: () => 'myclash-bout.png' };
  const made = await makePictures(order, signal);
  if (!('failed' in made)) return made.files[0]!;
  if (made.reported) return null;
  throw new Error(`The picture of a bout was not made: ${made.failed}`);
}

/** Calls `onSeen` once the element is on the screen; at once in a browser that cannot say so. Answers its end. */
function whenSeen(element: Element, onSeen: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    onSeen();
    return () => undefined;
  }
  const watch = new IntersectionObserver((entries) => {
    if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
    watch.disconnect();
    onSeen();
  });
  watch.observe(element);
  return () => watch.disconnect();
}

/**
 * The file of a bout's picture, ready before the press: Safari opens its share window in the press alone.
 * It is made once `place` was on the screen, and again for another content or another language.
 *
 * The races. A correction, a hiding or another language lands while a file is made, or after: a file is kept
 * with the face it shows and answers for no other one, so an old picture is never behind the button, and the
 * making of an old one is stopped. A poll that brings the same bout makes the same face, and nothing is drawn
 * again. Nothing is drawn while a replay plays (`playing`): one that began just before is stopped, and
 * comes at its end.
 *
 * `undefined`: not there yet. `null`: it cannot be made.
 */
export function useBoutPicture(face: CardFace, playing: boolean) {
  const key = JSON.stringify(face);
  const place = useRef<HTMLButtonElement>(null);
  const seen = useRef(false);
  const [made, setMade] = useState<{ of: FaceKey; file: File | null } | null>(null);
  const done = made?.of === key;

  useEffect(() => {
    if (playing || done || !place.current) return;
    const leaving = new AbortController();
    const { signal } = leaving;
    const make = () => {
      seen.current = true;
      void fileOf(key, signal)
        .catch((error: unknown) => {
          if (!signal.aborted) Sentry.captureException(error);
          return null;
        })
        .then((file) => {
          if (!signal.aborted) setMade({ of: key, file });
        });
    };
    if (seen.current) make();
    else signal.addEventListener('abort', whenSeen(place.current, make));
    return () => leaving.abort();
  }, [key, done, playing]);

  return { place, file: done ? made.file : undefined };
}
