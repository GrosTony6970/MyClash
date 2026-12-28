'use client';

import { useCallback, useEffect, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import type { RecapAnswer } from '@myclash/types/recap';
import { initialsOf } from '@myclash/ui/name-size';
import type { CardFace } from '@/lib/picture/card-face';
import { makePictures } from '@/lib/picture/card-picture';

const nameOf = (at: number) => `myclash-recap-${at + 1}.png`;

type Person = Extract<RecapAnswer, { ready: true }>['person'];

/** The files, and an address for each one that an `<img>` can show. */
type Pictures = { files: File[]; urls: string[] } | { failed: 'fonts' | 'canvas' };

/**
 * The pictures of these faces; null while they are drawn. When the page is left the drawing stops, and the browser
 * gets the memory of the files back.
 *
 * The faces change while the page stays when she picks the other language in the header. The addresses of the old
 * pictures are given back then, so the pictures are kept with their faces and answer for no other ones.
 */
export function usePictures(faces: CardFace[], person: Person) {
  const [pictures, setPictures] = useState<{ of: CardFace[]; made: Pictures } | null>(null);
  const [asked, setAsked] = useState(0);
  const { givenName, familyName, photoUrl } = person;

  useEffect(() => {
    const leaving = new AbortController();
    const { signal } = leaving;
    let urls: string[] = [];
    const portrait = { photoUrl, initials: initialsOf(givenName, familyName) };
    makePictures({ faces, nameOf, portrait }, signal)
      .then((made) => {
        // Left between the last file and this answer: nobody would give the memory back.
        if (signal.aborted) return;
        if (!('failed' in made)) urls = made.files.map((file) => URL.createObjectURL(file));
        setPictures({ of: faces, made: 'failed' in made ? made : { files: made.files, urls } });
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        Sentry.captureException(error);
        setPictures({ of: faces, made: { failed: 'canvas' } });
      });
    return () => {
      leaving.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [faces, photoUrl, givenName, familyName, asked]);

  const drawAgain = useCallback(() => {
    setPictures(null);
    setAsked((n) => n + 1);
  }, []);

  return { pictures: pictures?.of === faces ? pictures.made : null, drawAgain };
}
