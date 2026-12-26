/**
 * Tests for motion-rules.mjs: the rules of the shared motion file, each on a fixture of a few
 * lines, then the repo itself.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  motionCounts,
  motionFindings,
  PULSE_EXCEPTIONS,
  readMotionSources,
} from './motion-rules.mjs';
import { toRepoPath, walkRepoFiles } from './repo-scan.mjs';

const MOTION = `
@media (prefers-reduced-motion: no-preference) {
  @keyframes toast-enter {
    from { opacity: 0; }
    to { opacity: 1; }
  }
  .toast-enter { animation: toast-enter 180ms ease-out; }
}`;
/** The motion file with one more piece inside its media query. */
const withPiece = (piece) => MOTION.replace(/\}$/, `${piece}\n}`);
const TOAST = {
  path: 'packages/ui/src/components/Toast.tsx',
  text: "const c = 'toast-enter flex';",
};

const findings = ({ motionCss = MOTION, sources = [], appStyles = [] } = {}) =>
  motionFindings({ motionCss, sources: [TOAST, ...sources], appStyles });
const rules = (input) => findings(input).map((finding) => finding.rule);
const pulse = (text, path = 'apps/web-public/app/page.tsx') =>
  findings({ sources: [{ path, text }] });

// ── missing-keyframe ─────────────────────────────────────────────────────────

test('a clean motion file has no finding', () => {
  assert.deepEqual(findings(), []);
});

test('an animation that names a keyframe the motion file does not define is a finding', () => {
  const motionCss = MOTION.replace(/@keyframes[^]*?\n  }/, '');
  const [finding, ...rest] = findings({ motionCss });

  assert.equal(finding.rule, 'missing-keyframe');
  assert.match(finding.message, /packages\/ui\/src\/motion\.css/);
  assert.match(finding.message, /@keyframes toast-enter\b/);
  assert.deepEqual(rest, []);
});

test('every keyframe of a list is read, and `animation-name` too', () => {
  const css = (declaration) => MOTION.replace('animation: toast-enter 180ms ease-out', declaration);

  assert.deepEqual(rules({ motionCss: css('animation: toast-enter 1s, gone 2s linear') }), [
    'missing-keyframe',
  ]);
  assert.deepEqual(rules({ motionCss: css('animation-name: toast-enter, gone') }), [
    'missing-keyframe',
  ]);
});

test('a rule with no class is read too', () => {
  const motionCss = withPiece('::view-transition-old(card) { animation: gone 1s; }');
  const [finding, ...rest] = findings({ motionCss });

  assert.equal(finding.rule, 'missing-keyframe');
  assert.match(finding.message, /::view-transition-old\(card\) plays "gone"/);
  assert.deepEqual(rest, []);
});

test('the words, times and curves of an animation are not keyframes', () => {
  const value = 'toast-enter 180ms cubic-bezier(0, 0, 0.58, 1) 20ms 2 alternate both paused';

  assert.deepEqual(
    findings({ motionCss: MOTION.replace('toast-enter 180ms ease-out', value) }),
    [],
  );
});

test('a comment of the motion file defines and names nothing', () => {
  assert.deepEqual(findings({ motionCss: `/* .old { animation: old 1s; } */${MOTION}` }), []);
});

// ── unused-keyframe ──────────────────────────────────────────────────────────

const ORPHAN = '@keyframes tick { from { opacity: 0; } to { opacity: 1; } }';

test('a keyframe of the motion file that nothing plays is a finding', () => {
  const [finding, ...rest] = findings({ motionCss: withPiece(ORPHAN) });

  assert.equal(finding.rule, 'unused-keyframe');
  assert.match(finding.message, /packages\/ui\/src\/motion\.css/);
  assert.match(finding.message, /@keyframes tick\b/);
  assert.deepEqual(rest, []);
});

test('a keyframe is played by any rule: a pseudo-element, a view transition', () => {
  const sources = [{ path: 'packages/ui/src/Tick.tsx', text: "const c = 'motion-tick';" }];

  for (const selector of ['.motion-tick[data-from]::after', '::view-transition-new(card)']) {
    const motionCss = withPiece(`${ORPHAN} ${selector} { animation: tick 240ms ease-out; }`);
    assert.deepEqual(findings({ motionCss, sources }), [], selector);
  }
});

// ── outside-the-guard ────────────────────────────────────────────────────────

test('a rule that moves outside the media query is a finding', () => {
  const rule = '.toast-enter { animation: toast-enter 1s; }';

  for (const outside of [
    rule,
    `@media (prefers-reduced-motion: reduce) { ${rule} }`,
    `@media (prefers-reduced-motion: no-preference), print { ${rule} }`,
    `@media (min-width: 640px) { ${rule} }`,
  ]) {
    const [finding, ...rest] = findings({ motionCss: `${MOTION}\n${outside}` });
    assert.equal(finding?.rule, 'outside-the-guard', outside);
    assert.match(finding.message, /packages\/ui\/src\/motion\.css: \.toast-enter /);
    assert.deepEqual(rest, []);
  }
});

test('a rule that moves nothing may sit outside, and a guard may hold a second condition', () => {
  for (const piece of [
    '@media (prefers-reduced-motion: reduce) { ::view-transition-group(*) { animation-duration: 0s; } }',
    '.toast-enter { animation: none; }',
    '@media (prefers-reduced-motion: no-preference) and (min-width: 640px) { .toast-enter { animation: toast-enter 1s; } }',
  ])
    assert.deepEqual(findings({ motionCss: `${MOTION}\n${piece}` }), [], piece);
});

// ── unused-class ─────────────────────────────────────────────────────────────

const UNUSED = withPiece('.lonely { animation: toast-enter 1s; }');

test('a motion class that no source names is a finding', () => {
  const [finding, ...rest] = findings({ motionCss: UNUSED });

  assert.equal(finding.rule, 'unused-class');
  assert.match(finding.message, /packages\/ui\/src\/motion\.css/);
  assert.match(finding.message, /\.lonely\b/);
  assert.deepEqual(rest, []);
});

test('a longer name, a comment or a selector does not count as a use', () => {
  for (const text of [
    "const c = 'lonely-card very-lonely';",
    '// the entrance is lonely',
    "document.querySelector('.lonely');",
  ]) {
    const sources = [{ path: 'apps/web-public/app/page.tsx', text }];
    assert.deepEqual(rules({ motionCss: UNUSED, sources }), ['unused-class'], text);
  }
});

test('a class with no animation is not a motion class', () => {
  const motionCss = `${MOTION}\n.still { animation: none; }\n.plain { opacity: 1; }`;

  assert.deepEqual(findings({ motionCss }), []);
  assert.equal(motionCounts({ motionCss, sources: [] }).classes, 1);
});

// ── unguarded-pulse ──────────────────────────────────────────────────────────

test('a pulse with no guard is a finding, at its line', () => {
  const [finding, ...rest] = pulse('<div>\n  <i className="animate-pulse" />\n</div>');

  assert.equal(finding.rule, 'unguarded-pulse');
  assert.match(finding.message, /apps\/web-public\/app\/page\.tsx:2\b/);
  assert.match(finding.message, /motion-safe:animate-pulse/);
  assert.deepEqual(rest, []);
});

test('a pulse guarded either way is clean', () => {
  assert.deepEqual(pulse('<i className="motion-safe:animate-pulse" />'), []);
  assert.deepEqual(pulse('<i className="animate-pulse motion-reduce:animate-none" />'), []);
});

test('each pulse of a line needs its guard', () => {
  assert.equal(pulse("a ? 'animate-pulse' : 'motion-safe:animate-pulse'").length, 1);
  assert.deepEqual(pulse("a ? 'motion-safe:animate-pulse' : 'motion-safe:dark:animate-pulse'"), []);
  assert.equal(pulse("a ? 'dark:animate-pulse' : ''").length, 1);
});

test('the shared badge may pulse, and no other file', () => {
  const text = "pulsesInLessMotion ? 'animate-pulse' : ''";

  assert.deepEqual(PULSE_EXCEPTIONS, ['packages/ui/src/components/StatusBadge.tsx']);
  assert.deepEqual(pulse(text, PULSE_EXCEPTIONS[0]), []);
  assert.equal(pulse(text, 'apps/web-staff/src/components/MatchClock.tsx').length, 1);
});

test('a spinner keeps turning', () => {
  assert.deepEqual(pulse('<i className="animate-spin" />'), []);
});

// ── app-owned-keyframe ───────────────────────────────────────────────────────

const appStyle = (text) => [{ path: 'apps/web-public/src/styles/globals.css', text }];

test('an app that animates a class of a shared part is a finding', () => {
  const appStyles = appStyle('.toast-enter { animation: toast-enter 1s; }');
  const [finding, ...rest] = findings({ appStyles });

  assert.equal(finding.rule, 'app-owned-keyframe');
  assert.match(finding.message, /apps\/web-public\/src\/styles\/globals\.css/);
  assert.match(finding.message, /\.toast-enter\b/);
  assert.match(finding.message, /packages\/ui\/src\/components\/Toast\.tsx/);
  assert.deepEqual(rest, []);
});

test('an app that defines only a shared keyframe again is a finding', () => {
  const appStyles = appStyle('@keyframes toast-enter { from { opacity: 0; } }');
  const [finding, ...rest] = findings({ appStyles });

  assert.equal(finding.rule, 'app-owned-keyframe');
  assert.match(finding.message, /apps\/web-public\/src\/styles\/globals\.css/);
  assert.match(finding.message, /@keyframes toast-enter\b/);
  assert.deepEqual(rest, []);
});

test('an app may animate a class of its own, and may switch a shared one off', () => {
  const own = [{ path: 'apps/web-admin/app/admin/page.tsx', text: 'className="metric-card"' }];

  assert.deepEqual(
    findings({
      sources: own,
      appStyles: appStyle(
        '@keyframes enter { from { opacity: 0; } } .metric-card { animation: enter 420ms; }',
      ),
    }),
    [],
  );
  assert.deepEqual(findings({ appStyles: appStyle('.toast-enter { animation: none; }') }), []);
});

// ── The real repo ────────────────────────────────────────────────────────────

test('the repo is clean, and the scan found the motion file and the pulses', () => {
  const input = readMotionSources();
  const counts = motionCounts(input);

  assert.deepEqual(motionFindings(input), []);
  assert.ok(counts.keyframes >= 5, `keyframes: ${counts.keyframes}`);
  assert.ok(counts.classes >= 5, `classes: ${counts.classes}`);
  assert.ok(counts.pulses >= 20, `pulses: ${counts.pulses}`);
});

test("only the pad's clock asks its badge to pulse under less motion (ruling 1818)", () => {
  const naming = ['apps', 'packages']
    .flatMap((dir) => walkRepoFiles(dir, { extensions: ['.ts', '.tsx'] }))
    .filter((file) => !/\.test\./.test(file))
    .filter((file) => readFileSync(file, 'utf8').includes('pulsesInLessMotion'))
    .map((file) => toRepoPath(file, '.'));

  assert.deepEqual(naming.sort(), [
    'apps/web-staff/src/components/ScoringCenterControls.tsx',
    'packages/ui/src/components/StatusBadge.tsx',
  ]);
});

test('a class named only by a test or by the design-system page is not used', () => {
  const root = mkdtempSync(join(tmpdir(), 'motion-rules-'));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  try {
    write('packages/ui/src/motion.css', MOTION);
    write('packages/ui/src/Toast.test.tsx', TOAST.text);
    write('apps/web-admin/app/admin/design-system/page.tsx', TOAST.text);
    assert.deepEqual(
      motionFindings(readMotionSources(root)).map((finding) => finding.rule),
      ['unused-class'],
    );

    write(TOAST.path, TOAST.text);
    assert.deepEqual(motionFindings(readMotionSources(root)), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('every app gives its stylesheets', () => {
  const { appStyles } = readMotionSources();

  for (const app of ['web-admin', 'web-public', 'web-staff'])
    assert.ok(appStyles.some(({ path }) => path === `apps/${app}/src/styles/globals.css`));
});
