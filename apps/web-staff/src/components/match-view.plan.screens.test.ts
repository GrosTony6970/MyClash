/**
 * The bout screen builds its one plan before the scoring hook, and hands it to the hook that
 * prices the cards (slice 6 B6, ruling 1244) and to the rounds hook (B2b, B5). The scoring hook
 * runs before `usePadRounds`, so it cannot read `rounds.plan`: it is handed the plan itself. A
 * series of duels hands it on; any other bout hands null, and every side counts as one (976).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const view = readFileSync(join(__dirname, 'MatchView.tsx'), 'utf8');

describe('the bout screen’s one plan', () => {
  it('is built before the scoring hook, which is handed it on a series of duels', () => {
    const built = view.indexOf('const plan = useMemo(');
    const scoring = view.indexOf('useMatchScoringData({');

    expect(built).toBeGreaterThan(-1);
    expect(scoring).toBeGreaterThan(built);
    expect(view).toContain(
      'duelCards: plan.duels ? { plan, currentRound: match.currentRound ?? 1 } : null,',
    );
    // The hand-over sits in the scoring hook's call, not elsewhere.
    const handed = view.indexOf('duelCards: plan.duels');
    expect(handed).toBeGreaterThan(scoring);
    expect(handed).toBeLessThan(view.indexOf('});', scoring));
  });

  it('is the plan the rounds hook receives', () => {
    expect(view).toMatch(/usePadRounds\(\{\s+askWhoStarts,\s+plan,/);
  });
});
