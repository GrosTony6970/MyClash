import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The build-time check of the scanner's dist (packages/ui/scripts/check-scan-subpath.mjs),
// run on a fake dist so each promise is seen going red on its own.
const SCRIPT = resolve(__dirname, '../../scripts/check-scan-subpath.mjs');
const made: string[] = [];

/** A fake dist: the decoder, the root barrel, and any other emitted file by its dist path. */
function run(decoder: string, index: string, more: Record<string, string> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'ui-dist-'));
  made.push(cwd);
  const files = { 'scan/decoder.js': decoder, 'index.js': index, ...more };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, 'dist', path)), { recursive: true });
    writeFileSync(join(cwd, 'dist', path), text);
  }
  return spawnSync(process.execPath, [SCRIPT], { cwd, encoding: 'utf8' });
}

const LAZY = "cached ??= import('jsqr').then(f);";

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('check-scan-subpath', () => {
  it('passes a lazy decoder and a scanner-free barrel', () => {
    expect(run(LAZY, 'exports.Button = 1;').status).toBe(0);
  });

  it('names a decoder compiled to require as no longer lazy', () => {
    const result = run("const j = require('jsqr');", 'exports.Button = 1;');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('no longer lazy');
  });

  it('names a root barrel that mentions the scanner', () => {
    const result = run("import('jsqr')", "require('./scan');");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('mentions the scanner');
  });
});

// Slice 4, call 28: the TV's team lines stay behind @myclash/ui/team-show. The walk follows every
// relative require from the root barrel, so a leak through any root module is seen.
describe('check-scan-subpath: the root never reaches the team lines', () => {
  const ROOT = 'require("./components/tv");';
  const tv = (body: string) => ({
    'components/tv.js': `require("../utils/flow"); ${body}`,
    'utils/flow.js': 'exports.flow = 1;',
    'team-show/index.js': 'require("@myclash/types/team-swap");',
    'on-piste/index.js': 'exports.label = 1;',
  });

  it('passes a root that reaches other subpaths and the types root, never the team lines', () => {
    const files = tv('require("../on-piste"); require("@myclash/types");');
    expect(run(LAZY, ROOT, files).status).toBe(0);
  });

  it.each([
    [
      'the subpath, from a root module',
      'require("../team-show");',
      'components/tv.js requires ../team-show',
    ],
    ['a file inside it', 'require("../team-show/index");', 'requires ../team-show/index'],
    ['the swap rules', 'require("@myclash/types/team-swap");', 'requires @myclash/types/team-swap'],
    ['the line-ups', 'require("@myclash/types/lineups");', 'requires @myclash/types/lineups'],
    ['the subpath by name', 'require("@myclash/ui/team-show");', 'requires @myclash/ui/team-show'],
    [
      'the seat weapons',
      'require("@myclash/types/seat-weapons");',
      'requires @myclash/types/seat-weapons',
    ],
  ])('names a root module two requires deep that reaches %s', (_, body, said) => {
    const result = run(LAZY, ROOT, tv(body));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(said);
  });

  // Slice 6, review B8 I2: the series' sums are the API's; a screen's board is screen-board's.
  it('passes a root that reaches the screen board, and names one that reaches the series sums', () => {
    const screen = tv('require("@myclash/types/screen-board");');
    expect(run(LAZY, ROOT, screen).status).toBe(0);

    const result = run(LAZY, ROOT, tv('require("@myclash/types/series-board");'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "components/tv.js requires @myclash/types/series-board: the API's code must stay off the root",
    );
  });

  // Ruling 1824: every public page loads the root, and only the TVs present a final.
  it.each([
    ['its folder', 'require("../presentation");', 'the presentation must stay off the root'],
    ['a file of it', 'require("../presentation/sides");', 'requires ../presentation/sides'],
    ['the subpath by name', 'require("@myclash/ui/presentation");', '@myclash/ui/presentation'],
    ['its rules', 'require("@myclash/types/presentation");', '@myclash/types/presentation'],
  ])('names a root module that reaches the presentation: %s', (_, body, said) => {
    const files = { ...tv(body), 'presentation/index.js': '', 'presentation/sides.js': '' };
    const result = run(LAZY, ROOT, files);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(said);
  });

  it('passes a root that holds only which step to show', () => {
    const files = { ...tv('require("../utils/shown-step");'), 'utils/shown-step.js': '' };
    expect(run(LAZY, ROOT, files).status).toBe(0);
  });

  it('follows the walk past the first file: a leak in a module the root reaches through another', () => {
    const files = { ...tv(''), 'utils/flow.js': 'require("../team-show");' };
    const result = run(LAZY, ROOT, files);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('flow.js requires ../team-show');
  });
});
