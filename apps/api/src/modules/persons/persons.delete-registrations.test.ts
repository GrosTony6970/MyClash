/**
 * A Person's delete asks first whether they hold a Registration (ruling 1125b). The story: the
 * organiser deletes Anna while the database drops the connection on that read. MyClash cannot tell
 * whether Anna is registered, so it deletes nothing and says why.
 */
import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { PersonsService } from './persons.service';

const EVENT = 'event-1';
const ANNA = 'person-anna';

describe("a Person's delete when the Registration read fails", () => {
  it('stops with the error and deletes nothing', async () => {
    quietFailedCalls();
    const supabase = mockSupabase({
      registrations: { data: null, error: { message: 'connection reset' } },
      team_slots: { rows: [] },
      persons: { data: null, error: null },
    });
    const service = new PersonsService(supabase as never, {} as never, {} as never, {} as never);

    const error = await service.deletePerson(ANNA, EVENT).then(
      () => null,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as OwnWordsError).message).toBe('the read of registrations: no code');
    expect(selectsFor(supabase.from, 'registrations')).toEqual(['id']);
    expect(filtersFor(supabase.from, 'registrations', 'eq')).toEqual([['person_id', ANNA]]);
    expect(supabase.writes).toEqual([]);
  });
});
