import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

/** `absent`: a sentence of each page that loads its words by itself, and that no other page may load. */
export function sentencesThatLeaked({ name, absent = [] }, files) {
  return files.flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return absent
      .filter((sentence) => text.includes(sentence))
      .map(
        (sentence) => `${name}: ${basename(file)} holds "${sentence}", a word of one page alone.`,
      );
  });
}
