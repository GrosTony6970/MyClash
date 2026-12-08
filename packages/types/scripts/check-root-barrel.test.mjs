import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// The build-time check of the root barrel (check-root-barrel.mjs), run on a fake dist so each
// promise is seen going red on its own.
const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), 'check-root-barrel.mjs');
const made = [];

/** A fake dist: each emitted file by its dist path. */
function run(files) {
  const cwd = mkdtempSync(join(tmpdir(), 'types-dist-'));
  made.push(cwd);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, 'dist', path)), { recursive: true });
    writeFileSync(join(cwd, 'dist', path), text);
  }
  return spawnSync(process.execPath, [SCRIPT], { cwd, encoding: 'utf8' });
}

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const dist = (body) => ({
  'index.js': '__exportStar(require("./legal"), exports); require("./bracket");',
  'legal.js': 'exports.LEGAL_POLICIES = {};',
  'bracket.js': `require("./round-code"); require("@myclash/rules"); ${body}`,
  'round-code.js': 'exports.formatRoundCode = 1;',
  'rules-change.js': 'require("./forfeit-rules-change");',
  'forfeit-rules-change.js': 'exports.RULES_SAVE_KEYS = [];',
  'series-board.js': 'exports.seriesPoints = 1;',
});

// Each case starts a Node process: under 130 ms alone, 6 s once under the full chain's load, past
// the default 5 s. 30 s a case, so a loaded machine is not a red.
describe('check-root-barrel', { timeout: 30_000 }, () => {
  it('passes a root that reaches its modules and other packages, never the rules-lock code', () => {
    expect(run(dist('')).status).toBe(0);
  });

  it.each([
    ['the change lines', 'require("./rules-change");', 'bracket.js requires ./rules-change'],
    ['the forfeit paths', 'require("./forfeit-rules-change");', 'requires ./forfeit-rules-change'],
    [
      'the subpath by name',
      'require("@myclash/types/rules-change");',
      'requires @myclash/types/rules-change',
    ],
    ["the API's series sums", 'require("./series-board");', 'bracket.js requires ./series-board'],
    [
      'the series sums by name',
      'require("@myclash/types/series-board");',
      'requires @myclash/types/series-board',
    ],
  ])('names a root module two requires deep that reaches %s', (_, body, said) => {
    const result = run(dist(body));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(said);
  });

  it('names the barrel itself when it re-exports a value of the rules-lock code', () => {
    const files = { ...dist(''), 'index.js': '__exportStar(require("./rules-change"), exports);' };
    const result = run(files);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('dist/index.js requires ./rules-change');
  });

  it('names a relative require that is no file, since the walk cannot see past it', () => {
    const result = run(dist('require("./gone");'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('dist/bracket.js requires ./gone, which is no file');
  });

  it('names a dist with no root barrel', () => {
    const result = run({ 'legal.js': 'exports.x = 1;' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('index.js is missing');
  });
});
