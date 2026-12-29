/**
 * guide-labels.test.ts
 *
 * The organiser guide (apps/web-marketing/src/content/guide/{en,fr}) writes the name of a button, a
 * tab or a setting in bold, as the reader sees it on the screen. Nothing tied those words to the app:
 * six weeks after it was written, the guide named switches that had been renamed.
 *
 * This reads every bold text of a page and looks for it in the app's words of the SAME language.
 * Renaming a label turns it red, with the page and the line. It sees renamed words only: a button
 * that keeps its name and does something else is for a person to notice.
 *
 * Bold is also used to stress a word. Such a text passes when it reads as a sentence (it ends with a
 * full stop, or has `SENTENCE_WORDS` words), or when `guide-labels.emphasis.ts` lists it. A listed
 * text that no page uses any more, or that IS a label, fails too: the list cannot grow stale.
 *
 * It lives here and not in web-marketing, which depends on no workspace.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EMPHASIS } from './guide-labels.emphasis';
import { messages, type Locale } from './index';

const GUIDE = resolve(process.cwd(), '../../apps/web-marketing/src/content/guide');
const LOCALES: readonly Locale[] = ['en', 'fr'];
/** From this many words on, a bold text is a sentence, not a label. */
const SENTENCE_WORDS = 7;

/**
 * One spelling for what a page and a screen write differently: quotes, spaces, case, an icon before
 * the words, and the sign after them (a full stop, the star of a required field).
 */
const plain = (text: string): string =>
  text
    .replace(/<[^>]+>/gu, '')
    .replace(/\\/gu, '')
    .replace(/[’‘]/gu, "'")
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[\s.:,?!…*]+$/u, '')
    .replace(/^[^\p{L}\p{N}{]+/u, '')
    .toLowerCase();

const wordsOf = (tree: unknown, found: string[] = []): string[] => {
  if (typeof tree === 'string') found.push(tree);
  else for (const child of Object.values(tree as object)) wordsOf(child, found);
  return found;
};

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/**
 * What a page writes in the place of a `{hole}`: a number, a time, "…". Not any word: "{count}
 * assignments" then took "Freeze assignments" for a label, and a renamed button went unseen.
 */
const FILLED = '(?:\\d+(?:[:.,]\\d+)?|…)';

/**
 * Says whether a text is one of the app's labels. A page may shorten one at its bracket or its dash
 * ("Fold" for "Fold - top half against bottom half"), stop where a name follows ("Display for" for
 * "Display for {piste}"), and fill a `{count}` in.
 */
function labelsOf(locale: Locale): (text: string) => boolean {
  const exact = new Set<string>();
  const patterns: RegExp[] = [];
  for (const word of wordsOf(messages[locale])) {
    const label = plain(word);
    if (!label) continue;
    exact.add(label);
    exact.add(plain(label.split(/ [-–—(]/u)[0]!));
    exact.add(plain(label.split('{')[0]!));
    // Something of its own around the holes: "{name}" alone would match every text.
    if (label.includes('{') && /\p{L}{3}/u.test(label.replace(/\{\w+\}/gu, ''))) {
      const around = label.split(/\{\w+\}/u).map(escaped);
      patterns.push(new RegExp(`^${around.join(FILLED)}$`, 'u'));
    }
  }
  return (text) => exact.has(text) || patterns.some((pattern) => pattern.test(text));
}

const BOLD = /\*\*((?:\\\*|[^*])+)\*\*|<strong>([\s\S]*?)<\/strong>/gu;

interface Bold {
  text: string;
  where: string;
}

function boldOf(locale: Locale): Bold[] {
  const folder = join(GUIDE, locale);
  return readdirSync(folder).flatMap((file) => {
    const page = readFileSync(join(folder, file), 'utf8');
    return [...page.matchAll(BOLD)].map((match) => ({
      text: (match[1] ?? match[2] ?? '').replace(/\s+/gu, ' ').trim(),
      where: `${locale}/${file}:${page.slice(0, match.index).split('\n').length}`,
    }));
  });
}

const readsAsSentence = (text: string): boolean =>
  /[.?!]["»]?$/u.test(text) || text.split(' ').length >= SENTENCE_WORDS;

const faults: string[] = [];
let checked = 0;
for (const locale of LOCALES) {
  const isLabel = labelsOf(locale);
  const bold = boldOf(locale);
  checked += bold.length;
  const listed = new Map(EMPHASIS[locale].map((text) => [plain(text), text]));
  const used = new Set<string>();
  for (const { text, where } of bold) {
    const key = plain(text);
    // A sign alone (+, ×, −) is no word.
    if (!/\p{L}/u.test(key) || isLabel(key)) continue;
    used.add(key);
    if (listed.has(key) || readsAsSentence(text)) continue;
    faults.push(`${where}  "${text}" is no label of the app`);
  }
  for (const [key, text] of listed) {
    if (!used.has(key))
      faults.push(`guide-labels.emphasis.ts (${locale})  "${text}" is listed for nothing`);
  }
}

assert.ok(checked > 1000, `only ${checked} bold texts were read: is the guide at ${GUIDE}?`);
assert.deepEqual(
  faults,
  [],
  `The guide and the app disagree on ${faults.length} word(s):\n  ${faults.join('\n  ')}\n\n` +
    'A label was renamed: write its new name in the guide, in both languages.\n' +
    'The bold only stresses a word: list it in packages/i18n/src/guide-labels.emphasis.ts.\n',
);
console.log(
  `✓ the ${checked} bold texts of the guide are labels of the app, or listed as emphasis.`,
);
