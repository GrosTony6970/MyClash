import { expect, it, vi } from 'vitest';
import {
  PARIS_LINKED,
  makeService,
  seedWith,
  boardRows,
} from './assignment-board.team-pool.fixtures';

// The length helper has reads of its own and its own test: every bout is five minutes here.
vi.mock('../schedule/match-lengths', () => ({
  resolveMatchLengths: vi.fn((_db: unknown, _eventId: string, inputs: Array<{ id: string }>) =>
    Promise.resolve(new Map(inputs.map((input) => [input.id, 5]))),
  ),
}));

// Ben's Person is linked to no Global Person: nothing would stop him from refereeing his own bout.
it('marks the bracket bout of a Fighter MyClash knows no profile of', async () => {
  const entered = (id: string, globalPersonId: string | null) => ({
    id,
    person_id: `p-${id}`,
    tournament_id: 't-open',
    status: 'registered',
    persons: { global_person_id: globalPersonId },
  });
  const { service } = makeService({
    ...seedWith(PARIS_LINKED),
    registrations: { rows: [entered('reg-anna', 'g-anna'), entered('reg-ben', null)] },
  });

  const rows = await boardRows(service);

  expect(rows.pools.filter((p) => p.uncheckedFighters).map((p) => p.id)).toContain('match-ob-1');
});
