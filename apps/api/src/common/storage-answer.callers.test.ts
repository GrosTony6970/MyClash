import { BadRequestException } from '@nestjs/common';
import { StorageApiError } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClubsService } from '../modules/clubs/clubs.service';
import { storeEventImage } from '../modules/events/event-assets';
import { FightersService } from '../modules/fighters/fighters.service';
import { LeaguesService } from '../modules/leagues/leagues.service';
import { OrganizationsService } from '../modules/organizations/organizations.service';
import { WorkshopInstructorDetailsService } from '../modules/workshops/workshop-instructor-details.service';
import { WorkshopsService } from '../modules/workshops/workshops.service';
import { OwnWordsError } from './log-reason';
import { STORAGE_REFUSED_MESSAGE } from './storage-answer';
import { selectsFor, supabaseFrom } from './testing/supabase-chain';
import { quietFailedCalls } from './testing/quiet-failed-calls';

/**
 * Each file-store call that can fail answers through `storageFailed`: a refusal the file caused
 * is the 400 `storage_refused`, anything else is our own words (a scrubbed 500). The store's
 * text reaches nobody. The errors are storage-js's real shape for storage-api's answer: HTTP 400,
 * the real number in `statusCode`, the name in `code`.
 */

const STORE_TEXT = 'The object exceeded the maximum allowed size (anna-logo.png)';
const tooLarge = new StorageApiError(STORE_TEXT, 400, '413', 'storage', 'EntityTooLarge');
const denied = new StorageApiError(STORE_TEXT, 400, '403', 'storage', 'AccessDenied');
const noBucket = new StorageApiError('Bucket not found', 400, '404', 'storage', 'NoSuchBucket');

const png = { buffer: Buffer.from('png'), filename: 'logo.png', mimetype: 'image/png' };

/** A store whose bucket is there, and whose folder answers `upload`, `list` and `remove`. */
function storeAnswering(answers: { upload?: unknown; list?: unknown; remove?: unknown }) {
  const folder = {
    upload: vi.fn(async () => ({ data: null, error: answers.upload ?? null })),
    list: vi.fn(async () =>
      answers.list
        ? { data: null, error: answers.list }
        : { data: [{ name: 'logo.png' }], error: null },
    ),
    remove: vi.fn(async () => ({ data: [], error: answers.remove ?? null })),
    getPublicUrl: vi.fn(() => ({ data: { publicUrl: 'https://x/logo.png' } })),
  };
  return {
    getBucket: vi.fn(async () => ({ data: { id: 'bucket' }, error: null })),
    from: vi.fn(() => folder),
    folder,
  };
}

type Store = ReturnType<typeof storeAnswering>;

/** The access check before the call, answered: it is not what this file tests. */
function allow(service: object, method: string, value: unknown) {
  (service as Record<string, unknown>)[method] = vi.fn(async () => value);
}

const supabaseWith = (storage: Store, from: unknown = vi.fn()) =>
  ({ service: { storage, from }, anon: {} }) as never;

const uploads: ReadonlyArray<[string, string, (storage: Store) => Promise<unknown>]> = [
  [
    'a club logo',
    'the upload of a club logo',
    (storage) => {
      const service = new ClubsService(supabaseWith(storage));
      allow(service, 'getClubById', { id: 'club-1' });
      return service.uploadLogo('club-1', png);
    },
  ],
  [
    'an event image',
    'the upload of an event image',
    (storage) => storeEventImage(storage as never, 'events/event-1', png),
  ],
  [
    'a fighter photo',
    'the upload of a fighter photo',
    (storage) => {
      const service = new FightersService(supabaseWith(storage), {} as never);
      allow(service, 'resolveMyGlobalPersonId', 'gp-1');
      return service.uploadMyPhoto('user-1', png);
    },
  ],
  [
    'a league logo',
    'the upload of a league logo',
    (storage) => {
      const service = new LeaguesService(supabaseWith(storage), {} as never, {} as never);
      allow(service, 'assertCanManageLeague', undefined);
      return service.uploadLogo('league-1', png, 'user-1');
    },
  ],
  [
    'an organisation logo',
    'the upload of an organization logo',
    (storage) => {
      const service = new OrganizationsService(supabaseWith(storage));
      allow(service, 'assertOrgRole', undefined);
      return service.uploadLogo('org-1', 'user-1', png);
    },
  ],
  [
    'a workshop logo',
    'the upload of a workshop logo',
    (storage) => {
      const none = {} as never;
      const service = new WorkshopsService(supabaseWith(storage), none, none, none, none, none);
      allow(service, 'resolveWorkshopEvent', 'event-1');
      allow(service, 'assertCanManageEvent', undefined);
      return service.uploadLogo('workshop-1', 'user-1', png);
    },
  ],
  [
    'an instructor photo',
    'the upload of an instructor photo',
    (storage) =>
      new WorkshopInstructorDetailsService(supabaseWith(storage), {} as never).uploadPhoto(
        'line-1',
        png,
      ),
  ],
];

beforeEach(quietFailedCalls);

describe('a failed upload answers in our words', () => {
  it.each(uploads)(
    '%s the store refuses as too large is a 400 storage_refused',
    async (_, __, run) => {
      const failure = await run(storeAnswering({ upload: tooLarge })).catch((e: unknown) => e);
      expect(failure).toBeInstanceOf(BadRequestException);
      expect((failure as BadRequestException).getResponse()).toEqual({
        code: 'storage_refused',
        message: STORAGE_REFUSED_MESSAGE,
      });
    },
  );

  it.each(uploads)('%s the store denies is a fault, in our words', async (_, what, run) => {
    const failure = run(storeAnswering({ upload: denied }));
    await expect(failure).rejects.toBeInstanceOf(OwnWordsError);
    await expect(failure).rejects.toThrow(`${what}: AccessDenied (403)`);
  });
});

type From = ReturnType<typeof supabaseFrom>;

/** The logo's row as the read of `table` answers it, then the row the clearing write answers. */
const logoRow = (table: string, id: string) =>
  supabaseFrom({
    [table]: [
      { data: { id, logo_url: 'https://x/logo.png' }, error: null },
      { data: { id, logo_url: null }, error: null },
    ],
  });

// [label, noun, table, the selects of a removal that clears the logo, the door]
const removals: ReadonlyArray<
  [string, string, string, string[], (storage: Store, from: From) => Promise<unknown>]
> = [
  [
    'a club logo',
    'club',
    'clubs',
    ['id, logo_url', 'id, logo_url'],
    (storage, from) => new ClubsService(supabaseWith(storage, from)).deleteLogo('club-1'),
  ],
  [
    'a league logo',
    'league',
    'leagues',
    ['id, logo_url'],
    (storage, from) => {
      const service = new LeaguesService(supabaseWith(storage, from), {} as never, {} as never);
      allow(service, 'assertCanManageLeague', undefined);
      return service.deleteLogo('league-1', 'user-1');
    },
  ],
];

describe('a failed removal of a logo answers in our words', () => {
  it.each(removals)('%s: a list the store denies is a fault', async (_, noun, table, __, run) => {
    const from = logoRow(table, `${noun}-1`);
    const failure = run(storeAnswering({ list: denied }), from);
    await expect(failure).rejects.toBeInstanceOf(OwnWordsError);
    await expect(failure).rejects.toThrow(`the list of a ${noun} logo folder: AccessDenied (403)`);
    expect(selectsFor(from, table)).toEqual(['id, logo_url']);
  });

  // The site's own "not found" check runs ahead of `storageFailed`: a folder whose bucket is gone
  // holds no file to remove, so the logo is cleared all the same.
  it.each(removals)(
    '%s: a list of a bucket not found removes nothing',
    async (_, noun, table, selects, run) => {
      const from = logoRow(table, `${noun}-1`);
      const storage = storeAnswering({ list: noBucket });
      await expect(run(storage, from)).resolves.toMatchObject({ logo_url: null });
      expect(storage.folder.remove).not.toHaveBeenCalled();
      expect(selectsFor(from, table)).toEqual(selects);
    },
  );

  it.each(removals)(
    '%s: a removal the store denies is a fault',
    async (_, noun, table, __, run) => {
      const from = logoRow(table, `${noun}-1`);
      const failure = run(storeAnswering({ remove: denied }), from);
      await expect(failure).rejects.toBeInstanceOf(OwnWordsError);
      await expect(failure).rejects.toThrow(
        `the removal of ${noun} logo files: AccessDenied (403)`,
      );
      expect(selectsFor(from, table)).toEqual(['id, logo_url']);
    },
  );
});
