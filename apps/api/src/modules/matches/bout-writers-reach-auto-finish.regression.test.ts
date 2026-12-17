import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

describe('every writer of a bout reaches the Tournament auto-finish (S4)', () => {
  // S4: every door that ends a bout (a result, a void), puts one back, or deletes an unfought one
  // must reach the Tournament's auto-finish, or a Pools-only Tournament whose last bout ended that
  // way never ends. The helpers `fighter-bouts.ts` (`completeMatch`, `restoreMatchState`) and
  // `out-bouts.ts` write and hand the bouts back to these files, which pass them on. Source text,
  // like the DI guard beside it: the behaviour is in each service's own tests.
  it.each([
    ['./matches.service.ts', ['onMatchCompleted', 'onMatchVoided']],
    ['./clock.service.ts', ['onMatchCompleted']],
    ['./scoring.service.ts', ['onMatchCompleted']],
    ['./match-forfeits.service.ts', ['onMatchCompleted', 'onBoutPutBack']],
    ['./forfeit-side.ts', ['onMatchCompleted']],
    ['./fighter-status.service.ts', ['onMatchCompleted', 'onBoutPutBack']],
    ['../teams/team-status.service.ts', ['onMatchCompleted', 'onBoutPutBack']],
    // A delete asks `completeIfOver`: it may end a Tournament, never reopen one ended by hand.
    ['../registrations/assignments.service.ts', ['completeIfOver']],
    ['../phases/phases.service.ts', ['completeIfOver']],
  ])('%s, a writer of bouts, reaches the auto-finish by %j', (file, names) => {
    for (const name of names) expect(read(file), `${file} names ${name}`).toMatch(name);
  });

  it('the completion owner asks the Tournament on a void and on a put-back', () => {
    const src = read('../phases/match-completion.service.ts');
    const body = (name: string) => src.slice(src.indexOf(`async ${name}(`)).split('\n  }\n')[0];
    expect(body('onMatchVoided')).toMatch(/maybeCompleteTournament\(/);
    expect(body('onBoutPutBack')).toMatch(/maybeCompleteTournament\(/);
  });
});
