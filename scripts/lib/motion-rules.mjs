/**
 * The rules of the shared motion file, `packages/ui/src/motion.css`. `check-css-vars.mjs` runs
 * them.
 *
 * Why (known-deviations D24, now closed): the shared window, toast and selection bar named entrance
 * classes that only the organisers' stylesheet defined, so one part moved in one app and not in the
 * two others; and most pulses kept moving for a person who asked their device for less motion. A
 * class name with no rule behind it makes no error anywhere, so only a scan can see it.
 *
 * The scan reads text. That is why a motion class name is written whole in a source file, never
 * assembled from pieces.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { blankComments } from './blank-comments.mjs';
import { toRepoPath, walkRepoFiles } from './repo-scan.mjs';

const MOTION_FILE = 'packages/ui/src/motion.css';
const SHARED_PARTS = 'packages/ui/src/';
const NOT_A_USE = /\.test\.|^apps\/web-admin\/app\/admin\/design-system\//;

/**
 * The file of the one pulse that keeps moving under "less motion" (ruling 1818, DESIGN.md "Layout and
 * motion"): the dot of the pad's clock, a `StatusBadge` with `pulsesInLessMotion`. The rule does not
 * read this file; `status-badge-render.test.tsx` holds its default, and this module's test holds who
 * passes the prop. A spinner keeps turning too, so `animate-spin` is no rule's business.
 */
export const PULSE_EXCEPTIONS = ['packages/ui/src/components/StatusBadge.tsx'];

/** The words of an `animation` value that are not a keyframe's name. */
const ANIMATION_WORDS = new Set(
  (
    'none initial inherit unset revert revert-layer ease ease-in ease-out ease-in-out linear ' +
    'step-start step-end infinite normal reverse alternate alternate-reverse forwards backwards ' +
    'both running paused'
  ).split(' '),
);

/** The keyframes that one rule's body names in `animation` or `animation-name`. */
function keyframesNamed(body) {
  const names = [];
  for (const [, value] of body.matchAll(/(?<![\w-])animation(?:-name)?\s*:\s*([^;]+)/g)) {
    // `cubic-bezier(0, 0, 0.58, 1)` goes first: its commas are not those of the list.
    for (const word of value.replace(/[\w-]+\([^)]*\)/g, ' ').split(/[\s,!]+/)) {
      if (/^-?[a-z_]/i.test(word) && word !== 'important' && !ANIMATION_WORDS.has(word))
        names.push(word);
    }
  }
  return names;
}

/** Every rule of a stylesheet: its selector, its own declarations, and the blocks it sits in. */
function cssRules(css) {
  const text = blankComments(css);
  const rules = [];
  const open = [];
  let from = 0;
  for (const { 0: mark, index } of text.matchAll(/[{};]/g)) {
    const piece = text.slice(from, index).trim();
    from = index + 1;
    if (mark === '{') {
      open.push({ selector: piece.replace(/\s+/g, ' '), body: '' });
      continue;
    }
    if (open.length > 0) open.at(-1).body += `${piece};`;
    if (mark === '}' && open.length > 0) {
      const rule = open.pop();
      rules.push({ ...rule, within: open.map((block) => block.selector) });
    }
  }
  return rules;
}

/** The rules that play a keyframe, whatever their selector: a class, its `::after`, a view transition. */
function playingRules(css) {
  return cssRules(css)
    .map((rule) => ({ ...rule, keyframes: keyframesNamed(rule.body) }))
    .filter((rule) => rule.keyframes.length > 0);
}

/** Every class whose rule plays a keyframe, once. */
function motionClasses(css) {
  const names = playingRules(css).flatMap(({ selector }) =>
    [...selector.matchAll(/\.([a-z_-][\w-]*)/gi)].map((match) => match[1]),
  );
  return [...new Set(names)];
}

function keyframesDefined(css) {
  return [...blankComments(css).matchAll(/@keyframes\s+([\w-]+)/g)].map((match) => match[1]);
}

/** The one media query that takes a rule away from a person who asked for less motion. */
const GUARD = /^@media\s*\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)(\s+and\s[^,]+)?$/;

/** `.name` is a selector (a test's, a query's), not a use of the class. */
const namesClass = (code, name) => new RegExp(`(?<![\\w.-])${name}(?![\\w-])`).test(code);

/** Every pulse of a file. A line with `motion-reduce:animate-none` guards each pulse on it. */
function pulsesIn({ path, text }) {
  return text.split('\n').flatMap((line, index) =>
    [...line.matchAll(/(?<![\w-])((?:[\w-]+:)*)animate-pulse(?![\w-])/g)].map(([, variants]) => ({
      at: `${path}:${index + 1}`,
      guarded: variants.includes('motion-safe:') || line.includes('motion-reduce:animate-none'),
    })),
  );
}

function motionFileFindings(motionCss, sources) {
  const defined = new Set(keyframesDefined(motionCss));
  const playing = playingRules(motionCss);
  const played = new Set(playing.flatMap((rule) => rule.keyframes));
  const code = sources.map((source) => blankComments(source.text));
  return [
    ...playing.flatMap(({ selector, keyframes }) =>
      keyframes
        .filter((keyframe) => !defined.has(keyframe))
        .map((keyframe) => ({
          rule: 'missing-keyframe',
          message:
            `${MOTION_FILE}: ${selector} plays "${keyframe}", which the file does not define, so ` +
            `nothing moves. Add @keyframes ${keyframe} there.`,
        })),
    ),
    ...[...defined]
      .filter((keyframe) => !played.has(keyframe))
      .map((keyframe) => ({
        rule: 'unused-keyframe',
        message: `${MOTION_FILE}: no rule of the file plays @keyframes ${keyframe}. Delete it, or play it.`,
      })),
    ...playing
      .filter(({ within }) => !within.some((block) => GUARD.test(block)))
      .map(({ selector }) => ({
        rule: 'outside-the-guard',
        message:
          `${MOTION_FILE}: ${selector} moves for a person who asked for less motion. Put the rule ` +
          `inside @media (prefers-reduced-motion: no-preference).`,
      })),
    ...motionClasses(motionCss)
      .filter((name) => !code.some((text) => namesClass(text, name)))
      .map((name) => ({
        rule: 'unused-class',
        message:
          `${MOTION_FILE}: no part of an app names .${name} (a test and the design-system ` +
          `page do not count). Delete the class and its keyframe, or write its name whole.`,
      })),
  ];
}

function pulseFindings(sources) {
  return sources
    .filter((source) => !PULSE_EXCEPTIONS.includes(source.path))
    .flatMap(pulsesIn)
    .filter((pulse) => !pulse.guarded)
    .map(({ at }) => ({
      rule: 'unguarded-pulse',
      message:
        `${at} pulses for a person who asked for less motion. ` +
        `Write motion-safe:animate-pulse.`,
    }));
}

function appStyleFindings(motionCss, sources, appStyles) {
  const shared = new Set(keyframesDefined(motionCss));
  const parts = sources
    .filter((source) => source.path.startsWith(SHARED_PARTS))
    .map((source) => ({ path: source.path, code: blankComments(source.text) }));
  return appStyles.flatMap(({ path, text }) => [
    ...motionClasses(text).flatMap((name) => {
      const part = parts.find(({ code }) => namesClass(code, name));
      if (!part) return [];
      return {
        rule: 'app-owned-keyframe',
        message:
          `${path} animates .${name}, which the shared part ${part.path} uses, so the part would ` +
          `move in this app only. Move the class and its keyframe to ${MOTION_FILE}.`,
      };
    }),
    ...keyframesDefined(text)
      .filter((keyframe) => shared.has(keyframe))
      .map((keyframe) => ({
        rule: 'app-owned-keyframe',
        message:
          `${path} defines @keyframes ${keyframe} again, so the shared movement of ` +
          `${MOTION_FILE} would be another one in this app. Delete it, or give it its own name.`,
      })),
  ]);
}

/** A motion class: a class selector of motion.css whose rule sets `animation` or `animation-name`. */
export function motionFindings({ motionCss, sources, appStyles }) {
  return [
    ...motionFileFindings(motionCss, sources),
    ...pulseFindings(sources),
    ...appStyleFindings(motionCss, sources, appStyles),
  ];
}

/** What the scan saw. A zero means that it read nothing, not that the repo is clean. */
export function motionCounts({ motionCss, sources }) {
  return {
    keyframes: keyframesDefined(motionCss).length,
    classes: motionClasses(motionCss).length,
    pulses: sources.flatMap(pulsesIn).length,
  };
}

/** The files the rules read: `{ motionCss, sources, appStyles }`. */
export function readMotionSources(root = process.cwd()) {
  const read = (dir, extensions) =>
    walkRepoFiles(join(root, dir), { extensions }).map((file) => ({
      path: toRepoPath(file, root),
      text: readFileSync(file, 'utf8'),
    }));
  return {
    motionCss: readFileSync(join(root, MOTION_FILE), 'utf8'),
    sources: ['apps', 'packages']
      .flatMap((dir) => read(dir, ['.ts', '.tsx']))
      .filter(({ path }) => !NOT_A_USE.test(path)),
    appStyles: read('apps', ['.css']),
  };
}
