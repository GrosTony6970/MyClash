import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The organiser's popup presents the Fighters of a final too (ruling 1824). The part is a prop of the
 * scoreboard: a screen that hands `null` type-checks, and shows a 0–0 scoreboard while the referee
 * speaks. `tests/a11y/tv-presentation.spec.ts` opens the popup in a browser; this says it without one.
 */
describe('the projector popup', () => {
  const source = readFileSync(join(__dirname, 'page.tsx'), 'utf8');

  it('hands the scoreboard the presentation', () => {
    expect(source).toContain("import { PresentationShow } from '@myclash/ui/presentation';");
    expect(source).toContain('presentation={PresentationShow}');
  });
});
