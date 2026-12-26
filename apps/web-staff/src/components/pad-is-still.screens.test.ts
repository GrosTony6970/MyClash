/**
 * The scoring screen of the pad gets none of the shared movements (call E, ruling 1805). The pad's
 * size of the history adds no entrance (`MatchTimeline.motion.test.tsx` in `@myclash/ui`); this pin
 * holds the second lock: both screens that show the history say that nothing in it is armed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(join(__dirname, name), 'utf8');

/** Each `<MatchTimeline … />` of the screen. */
const histories = (source: string) => source.match(/<MatchTimeline\b[\s\S]*?\/>/g) ?? [];

describe('the history on the pad is not armed', () => {
  it.each(['ScoringCenterControls.tsx', 'MatchResultOverlay.tsx'])('%s', (screen) => {
    const drawn = histories(read(screen));
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toContain('armed={false}');
  });
});
