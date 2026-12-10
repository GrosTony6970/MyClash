/**
 * A profile MyClash mints from an entry carries no gender (ruling 1326, Call 58).
 *
 * Marc adds Zoé to the Lyon Team Cup with her address and "Woman". No profile has her name or
 * her address, so the resolver mints one, with her address on it. Before 7b the resolver copied
 * "woman" onto that profile; Zoé's next sign-in claims the profile, and the women rule would then
 * lend Marc's value at another organiser's Event, never chosen by her. Now the entry keeps Marc's
 * value and the profile has none until Zoé sets it.
 *
 * The REAL resolver runs over the database double: a resolver stub would show only what
 * `createPerson` sends it, and the copy happens inside the resolver.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { GlobalPersonResolverService } from '../identity/global-person-resolver.service';
import { CsvImportService } from './csv-import.service';
import type { CreatePersonDto } from './dto/persons.dto';
import { PersonsService } from './persons.service';

// What the claim sync does with a saved row is tested beside it (`auth/claimed-person-sync.test.ts`).
vi.mock('../auth/claimed-person-sync', () => ({
  freeRowOfAnotherAddress: vi.fn(),
  syncRowsOfClaimedProfile: vi.fn(),
}));

const ZOE: CreatePersonDto = {
  givenName: 'Zoé',
  familyName: 'Exemple',
  email: 'zoe@example.com',
  genderCategory: 'woman',
} as CreatePersonDto;

describe('Marc adds Zoé, and MyClash makes her a profile', () => {
  it("keeps Marc's gender on the entry and puts none on the profile it mints", async () => {
    const db = mockSupabase({
      persons: { rows: [], returning: { id: 'p-zoe', clubs: null } },
      global_persons: { rows: [], returning: { id: 'gp-zoe' } },
    });
    const resolver = new GlobalPersonResolverService(db as never);
    const persons = new PersonsService(db as never, new CsvImportService(), {} as never, resolver);

    const created = await persons.createPerson('ev-lyon', ZOE, 'u-marc');

    expect(created).toMatchObject({ globalPersonId: 'gp-zoe', mintedIdentity: 'first_sighting' });
    expect(selectsFor(db.from, 'global_persons')).toEqual([
      'id, email, given_name, family_name, deleted_at, merged_into_id, account_deleted_at',
      'id',
    ]);
    const [profile] = writesTo(db, 'global_persons').map((write) => write.row);
    expect(profile).toEqual(
      expect.objectContaining({
        given_name: 'Zoé',
        email: 'zoe@example.com',
        gender_category: null,
      }),
    );
    const [entry] = writesTo(db, 'persons').map((write) => write.row);
    expect(entry).toEqual(
      expect.objectContaining({ global_person_id: 'gp-zoe', gender_category: 'woman' }),
    );
  });
});
