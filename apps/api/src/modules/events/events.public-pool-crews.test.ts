/**
 * The referees of a Pool as the public Pools page lists them: the Event's order of its roles, then
 * by name, whatever order the duties were written in. Who they are is `published-pool-crews.test.ts`'s.
 */
import { expect, it } from 'vitest';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { EventsService } from './events.service';

const duty = (id: string, person: string, role: string, match: string | null) => ({
  id,
  event_id: 'event-1',
  scope_type: match ? 'match' : 'pool',
  pool_id: match ? null : 'pool-1',
  match_id: match,
  role,
  status: 'assigned',
  person_id: person,
});
const person = (id: string, given_name: string) => ({ id, given_name, family_name: 'Ref' });

it('lists the director first, then each role by name', async () => {
  const db = mockSupabase({
    referee_assignments: {
      rows: [
        duty('d1', 'gp-1', 'table', null),
        duty('d2', 'gp-2', 'director', 'm-1'),
        duty('d3', 'gp-3', 'director', 'm-2'),
        duty('d4', 'gp-4', 'assessor', null),
        duty('d5', 'gp-5', 'assessor', null),
      ],
    },
    matches: { rows: ['m-1', 'm-2'].map((id) => ({ id, pool_id: 'pool-1', status: 'scheduled' })) },
    global_persons: {
      rows: [
        person('gp-1', 'Anna'),
        person('gp-2', 'Zoé'),
        person('gp-3', 'Marc'),
        person('gp-4', 'Paul'),
        person('gp-5', 'Éric'),
      ],
    },
    referee_skills: {
      rows: [
        { id: 'table', name: 'Table', color: 'purple', sort_order: 3 },
        { id: 'assessor', name: 'Assessor', color: 'blue', sort_order: 2 },
        { id: 'director', name: 'Director', color: 'orange', sort_order: 1 },
      ],
    },
  });
  const service = new EventsService(
    db as never,
    {} as never,
    {} as never,
    createRulesetRegistry(),
    undefined,
    {} as never,
  );
  const crews = await (
    service as unknown as {
      getPublishedRefereesByPool: (
        eventId: string,
        poolIds: string[],
      ) => Promise<Map<string, Array<{ role: string; displayName: string }>>>;
    }
  ).getPublishedRefereesByPool('event-1', ['pool-1']);
  expect(crews.get('pool-1')!.map((chip) => `${chip.role}: ${chip.displayName}`)).toEqual([
    'director: Marc Ref',
    'director: Zoé Ref',
    'assessor: Éric Ref',
    'assessor: Paul Ref',
    'table: Anna Ref',
  ]);
  expect(selectsFor(db.from, 'referee_skills')).toEqual(['id, name, color, sort_order']);
});
