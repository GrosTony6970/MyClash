/**
 * Who reads the kept hits (ruling 1294; review FX2 I-A; ruling 1295): the swap cue only. Source pins,
 * moved out of `sent-hits-swap-only.test.ts` (Size rule); the behaviour is there.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('the kept hits reach the swap cue and nothing else', () => {
  const src = join(__dirname, '..');
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sources(path);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
    });

  it('only the swap cue’s count of Exchanges reads them; the bout screen hands it the rows', () => {
    const readers = sources(src)
      .filter((path) => readFileSync(path, 'utf8').includes('sentExchanges'))
      .map((path) => relative(src, path).split(sep).join('/'));
    expect(readers.sort()).toEqual([
      'hooks/useMatchScoringData.ts',
      'hooks/useSwapCue.ts',
      'lib/swap-cue.ts',
    ]);
    // The cue's hook only hands the rows on, and keeps its memo on them: named three times
    // (taken out of `scoring`, handed to `survivorCueOf`, a memo input), never read.
    const hook = readFileSync(join(src, 'hooks', 'useSwapCue.ts'), 'utf8');
    expect(hook.match(/sentExchanges/g)).toHaveLength(3);
    expect(hook).not.toMatch(/sentExchanges\s*[.[]/);

    const view = readFileSync(join(src, 'components', 'MatchView.tsx'), 'utf8');
    const cue = view.slice(
      view.indexOf('useSwapCue('),
      view.indexOf('});', view.indexOf('useSwapCue(')),
    );
    expect(cue).toContain('    scoring,\n');
  });

  it('the swap cue counts the round shown from the rows, for the light and for the taps', () => {
    const hook = readFileSync(join(src, 'hooks', 'useSwapCue.ts'), 'utf8');

    expect(hook).toContain('const exchanges = swapExchanges(match, series, scoring);');
    // Survivor's sides from the same rows (ruling 1295), for the light and the taps alike.
    expect(hook).toMatch(
      /survivorCueOf\(\{\s+match,\s+matchFormat,\s+shown: series,\s+rows: \{ activeExchanges, pendingExchanges, sentExchanges, boutHeld, lineups \},\s+afterblowMode,\s+\}\)/,
    );
    expect(hook).toContain(
      'const { activeExchanges, pendingExchanges, sentExchanges, boutHeld, lineups } = scoring;',
    );
    expect(hook).toContain(
      'swapBoutOf({ match, matchFormat, series, exchanges, survivor, levelSteps, answers })',
    );
    expect(hook).toContain(
      'swapCountsOf({ match, matchFormat, series, exchanges, survivor, levelSteps })',
    );
  });
});
