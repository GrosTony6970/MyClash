/**
 * workshops.service.test.ts
 *
 * Pins:
 *   - createWorkshop persists `title` (not the legacy `name`) and never
 *     writes the non-existent `location_label` column on workshops.
 *   - createWorkshop persists venueId and refuses cross-org venue refs.
 *   - updateWorkshop accepts venueId (and `null` to clear).
 *   - write paths assert the org role before touching the DB.
 */

import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { WorkshopsService } from './workshops.service';

type Result<T = unknown> = { data: T | null; error: { message: string } | null };

interface Stubs {
  existingSlug?: Result<{ id: string } | null>;
  venueOrg?: Result<{ organization_id: string } | null>;
  eventOrg?: Result<{ organization_id: string } | null>;
  workshopRow?: Result<{ event_id: string } | null>;
  finalRow?: Result<Record<string, unknown>>;
}

function buildSupabase(stubs: Stubs) {
  const inserts: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];

  let workshopsMaybeSingleCalls = 0;

  const service = {
    from: vi.fn((table: string) => {
      if (table === 'workshops') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn(() => {
            workshopsMaybeSingleCalls += 1;
            // 1st workshops probe: slug-uniqueness (createWorkshop) OR
            // event_id resolution (updateWorkshop).
            if (workshopsMaybeSingleCalls === 1) {
              return Promise.resolve(
                stubs.existingSlug ?? stubs.workshopRow ?? { data: null, error: null },
              );
            }
            return Promise.resolve({ data: null, error: null });
          }),
          insert: vi.fn((payload: Record<string, unknown>) => {
            inserts.push(payload);
            return {
              select: vi.fn().mockReturnThis(),
              single: vi
                .fn()
                .mockResolvedValue(
                  stubs.finalRow ?? { data: { id: 'w-1', ...payload }, error: null },
                ),
            };
          }),
          update: vi.fn((payload: Record<string, unknown>) => {
            updates.push(payload);
            return {
              eq: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnThis(),
                single: vi
                  .fn()
                  .mockResolvedValue(
                    stubs.finalRow ?? { data: { id: 'w-1', ...payload }, error: null },
                  ),
              }),
            };
          }),
        };
      }
      if (table === 'venues') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi
            .fn()
            .mockResolvedValue(
              stubs.venueOrg ?? { data: { organization_id: 'org-1' }, error: null },
            ),
        };
      }
      if (table === 'events') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi
            .fn()
            .mockResolvedValue(
              stubs.eventOrg ?? { data: { organization_id: 'org-1' }, error: null },
            ),
        };
      }
      return {} as never;
    }),
  };

  return { service: { service }, inserts, updates };
}

const makeNotifications = () => ({
  scheduleWorkshopSessionStarting: vi.fn().mockResolvedValue(undefined),
});
const makeFollowNotifications = () => ({
  scheduleWorkshopStarting: vi.fn().mockResolvedValue(undefined),
});
const makeNotificationEvents = () => ({ workshopCancelled: vi.fn().mockResolvedValue(undefined) });
const makeOrgs = () => ({ assertOrgRole: vi.fn().mockResolvedValue(undefined) });
const makePrivacy = () => ({
  hiddenWorkshopGlobalPersonIds: vi.fn().mockResolvedValue(new Set<string>()),
});

function makeService(service: unknown) {
  return new WorkshopsService(
    service as never,
    makeNotifications() as never,
    makeNotificationEvents() as never,
    makeOrgs() as never,
    makePrivacy() as never,
    makeFollowNotifications() as never,
  );
}

describe('WorkshopsService — create/update columns', () => {
  it('createWorkshop persists `title` and never writes `name`/`location_label`', async () => {
    const { service, inserts } = buildSupabase({
      venueOrg: { data: { organization_id: 'org-1' }, error: null },
      eventOrg: { data: { organization_id: 'org-1' }, error: null },
    });
    const svc = makeService(service);

    await svc.createWorkshop(
      'event-1',
      {
        slug: 'longsword-fundamentals',
        title: 'Longsword Fundamentals',
        capacity: 16,
        venueId: 'v-1',
      },
      'user-1',
    );

    expect(inserts[0]).toMatchObject({
      event_id: 'event-1',
      slug: 'longsword-fundamentals',
      title: 'Longsword Fundamentals',
      venue_id: 'v-1',
    });
    expect(inserts[0]).not.toHaveProperty('name');
    expect(inserts[0]).not.toHaveProperty('location_label');
  });

  it('createWorkshop refuses a cross-org venue reference', async () => {
    const { service } = buildSupabase({
      venueOrg: { data: { organization_id: 'org-A' }, error: null },
      eventOrg: { data: { organization_id: 'org-B' }, error: null },
    });
    const svc = makeService(service);

    await expect(
      svc.createWorkshop(
        'event-1',
        { slug: 'foo', title: 'Foo', capacity: 16, venueId: 'v-of-other-org' },
        'user-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('updateWorkshop writes venue_id: null when the operator clears the default venue', async () => {
    const { service, updates } = buildSupabase({
      workshopRow: { data: { event_id: 'event-1' }, error: null },
    });
    const svc = makeService(service);

    await svc.updateWorkshop('w-1', { venueId: null }, 'user-1');

    expect(updates[0]).toMatchObject({ venue_id: null });
  });
});

/**
 * The ✕ on a board card removes a session, and its bookings go with it (ON DELETE CASCADE). The
 * people booked are told first (operator ruling, 2026-11-09: warn them, then delete).
 */
describe('WorkshopsService — deleteSession (unschedule)', () => {
  type Failure = { message: string } | null;
  /** A table that answers one row to a read, and records each write in `steps`. */
  function table(row: Record<string, unknown>, steps: string[], errors: Record<string, Failure>) {
    const api: Record<string, unknown> = {};
    const write = (what: string) => ({
      eq: vi.fn((_col: string, id: string) => {
        steps.push(`${what.replace('{id}', id)}`);
        return Promise.resolve({ error: errors[what.split(' ')[0]!] ?? null });
      }),
    });
    return Object.assign(api, {
      select: vi.fn(() => api),
      eq: vi.fn(() => api),
      maybeSingle: vi.fn(() => Promise.resolve({ data: row, error: null })),
      update: vi.fn((payload: unknown) => write(`update {id} ${JSON.stringify(payload)}`)),
      delete: vi.fn(() => write('delete {id}')),
    });
  }

  function build({ cancelFails = null as Failure, deleteFails = null as Failure } = {}) {
    // What happened, in order: the session write, the notice, the delete.
    const steps: string[] = [];
    const errors = { update: cancelFails, delete: deleteFails };
    const tables: Record<string, unknown> = {
      workshop_sessions: table({ workshop_id: 'w-1', status: 'running' }, steps, errors),
      workshops: table({ event_id: 'event-1' }, steps, errors),
      events: table({ organization_id: 'org-1' }, steps, errors),
    };
    const supabase = { service: { from: vi.fn((t: string) => tables[t]) } };
    const notices = {
      workshopCancelled: vi.fn(async (id: string) => {
        steps.push(`notice ${id}`);
      }),
    };
    const svc = new WorkshopsService(
      supabase as never,
      makeNotifications() as never,
      notices as never,
      makeOrgs() as never,
      makePrivacy() as never,
      makeFollowNotifications() as never,
    );
    return { svc, steps, notices };
  }

  it('cancels the session, tells the people booked, then deletes it', async () => {
    const { svc, steps } = build();

    await svc.deleteSession('sess-1', 'user-1');

    // Cancelled first: the booking door then refuses it, so no booking lands untold.
    expect(steps).toEqual([
      'update sess-1 {"status":"cancelled"}',
      'notice sess-1',
      'delete sess-1',
    ]);
  });

  it('neither tells nor deletes when the session cannot be cancelled', async () => {
    quietFailedCalls();
    const { svc, steps } = build({ cancelFails: { message: 'reset' } });

    const answer = await svc.deleteSession('sess-1', 'user-1').catch((e: unknown) => e);
    expect(answer).toBeInstanceOf(OwnWordsError);
    expect((answer as Error).message).toBe('the write of workshop_sessions: no code');
    expect(steps).toEqual(['update sess-1 {"status":"cancelled"}']);
  });

  it('puts the status back and keeps the session when the notice cannot be queued', async () => {
    const { svc, steps, notices } = build();
    notices.workshopCancelled.mockRejectedValueOnce(new Error('queue down'));

    await expect(svc.deleteSession('sess-1', 'user-1')).rejects.toThrow('queue down');
    // Nobody was told: it must not stay cancelled while the board shows it as running.
    expect(steps).toEqual([
      'update sess-1 {"status":"cancelled"}',
      'update sess-1 {"status":"running"}',
    ]);
  });

  it('answers a failed delete as a failure, the session left cancelled', async () => {
    quietFailedCalls();
    const { svc, steps } = build({ deleteFails: { message: 'reset' } });

    const answer = await svc.deleteSession('sess-1', 'user-1').catch((e: unknown) => e);
    expect(answer).toBeInstanceOf(OwnWordsError);
    expect((answer as Error).message).toBe('the write of workshop_sessions: no code');
    expect(steps).toEqual([
      'update sess-1 {"status":"cancelled"}',
      'notice sess-1',
      'delete sess-1',
    ]);
  });
});

describe('WorkshopsService — uploadLogo', () => {
  // Storage-aware supabase fake: workshops (resolveWorkshopEvent + the
  // cover_image_url update), events (org-role gate), and a storage client.
  function buildLogoSupabase() {
    const updates: Record<string, unknown>[] = [];
    const storage = {
      getBucket: vi.fn().mockResolvedValue({ data: { name: 'workshop-assets' }, error: null }),
      createBucket: vi.fn(),
      from: vi.fn().mockReturnValue({
        upload: vi.fn().mockResolvedValue({ error: null }),
        getPublicUrl: vi
          .fn()
          .mockReturnValue({ data: { publicUrl: 'https://cdn.test/workshops/w-1/logo.png' } }),
      }),
    };
    const client = {
      from: vi.fn((table: string) => {
        if (table === 'workshops') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: { event_id: 'event-1' }, error: null }),
            update: vi.fn((payload: Record<string, unknown>) => {
              updates.push(payload);
              return { eq: vi.fn().mockResolvedValue({ error: null }) };
            }),
          };
        }
        if (table === 'events') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi
              .fn()
              .mockResolvedValue({ data: { organization_id: 'org-1' }, error: null }),
          };
        }
        return {} as never;
      }),
      storage,
    };
    return { supabase: { service: client }, updates, storage };
  }

  it('writes cover_image_url to the workshop-assets bucket and returns the URL', async () => {
    const { supabase, updates, storage } = buildLogoSupabase();
    const svc = makeService(supabase);

    const result = await svc.uploadLogo('w-1', 'user-1', {
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      filename: 'my logo!.png',
      mimetype: 'image/png',
    });

    expect(result).toEqual({ url: 'https://cdn.test/workshops/w-1/logo.png' });
    expect(storage.from).toHaveBeenCalledWith('workshop-assets');
    expect(updates[0]).toMatchObject({
      cover_image_url: 'https://cdn.test/workshops/w-1/logo.png',
    });
  });

  it('rejects a non-image mimetype', async () => {
    const { supabase } = buildLogoSupabase();
    const svc = makeService(supabase);

    await expect(
      svc.uploadLogo('w-1', 'user-1', {
        buffer: Buffer.from('hello'),
        filename: 'logo.svg',
        mimetype: 'image/svg+xml',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

// ── Session roster ─────────────────────────────────────────────────────────────

/**
 * Table-keyed thenable chain, enough for getSessionRoster's read path:
 * authorization probes (maybeSingle) plus the two list queries (awaited).
 */
interface RosterChain extends Promise<Result<unknown>> {
  select: (cols: string) => RosterChain;
  eq: () => RosterChain;
  in: () => RosterChain;
  order: () => RosterChain;
  maybeSingle: () => Promise<Result<unknown>>;
}

function buildRosterSupabase(rowsByTable: Record<string, Result<unknown>>) {
  const selects: Record<string, string> = {};
  return {
    from: vi.fn((table: string) => {
      const result = rowsByTable[table] ?? { data: null, error: null };
      const chain = Promise.resolve(result) as unknown as RosterChain;
      chain.select = vi.fn((cols: string) => {
        selects[table] = cols;
        return chain;
      });
      chain.eq = vi.fn(() => chain);
      chain.in = vi.fn(() => chain);
      chain.order = vi.fn(() => chain);
      chain.maybeSingle = vi.fn().mockResolvedValue(result);
      return chain;
    }),
    selects,
  };
}

describe('WorkshopsService — session roster', () => {
  it('resolves the club from the event-scoped persons row, even when the name comes from the global profile', async () => {
    const supabase = buildRosterSupabase({
      workshop_sessions: { data: { workshop_id: 'w-1' }, error: null },
      global_persons: { data: { id: 'gp-instructor' }, error: null },
      workshop_instructors: { data: { id: 'wi-1' }, error: null },
      workshop_enrollments: {
        data: [
          {
            id: 'enr-1',
            status: 'confirmed',
            position: null,
            enrolled_at: '2026-05-22T10:00:00.000Z',
            user_id: 'person-1',
            global_person_id: 'gp-1',
            global_persons: { id: 'gp-1', given_name: 'Léo', family_name: 'Ferrand' },
          },
          {
            id: 'enr-2',
            status: 'waitlisted',
            position: 1,
            enrolled_at: '2026-05-22T10:05:00.000Z',
            user_id: 'person-2',
            global_person_id: null,
            global_persons: null,
          },
        ],
        error: null,
      },
      persons: {
        data: [
          {
            id: 'person-1',
            given_name: 'Leo',
            family_name: 'Ferrand',
            clubs: { id: 'club-1', name: 'Cercle des Cerisiers', abbreviation: 'CDC' },
          },
          { id: 'person-2', given_name: 'Robin', family_name: 'Duval', clubs: null },
        ],
        error: null,
      },
    });

    const roster = await makeService({ service: supabase }).getSessionRoster('sess-1', 'user-1');

    // Club lives on persons.club_id — global_persons carries none, so the
    // persons lookup must run for EVERY enrollee, not only the unnamed ones.
    expect(supabase.selects['persons']).toContain('clubs');
    expect(roster[0]?.persons).toEqual({
      id: 'gp-1',
      givenName: 'Léo',
      familyName: 'Ferrand',
      clubs: { id: 'club-1', name: 'Cercle des Cerisiers', abbreviation: 'CDC' },
    });
    expect(roster[1]?.persons).toEqual({
      id: 'person-2',
      givenName: 'Robin',
      familyName: 'Duval',
      clubs: null,
    });
  });

  it('marks as a guest the roster person no account holds (ruling 264)', async () => {
    const booking = (id: string, person: string) => ({
      id,
      status: 'confirmed',
      position: null,
      enrolled_at: '2026-05-22T10:00:00.000Z',
      user_id: person,
      global_person_id: null,
      global_persons: null,
    });
    const supabase = buildRosterSupabase({
      workshop_sessions: { data: { workshop_id: 'w-1' }, error: null },
      global_persons: { data: { id: 'gp-instructor' }, error: null },
      workshop_instructors: { data: { id: 'wi-1' }, error: null },
      workshop_enrollments: {
        data: [booking('enr-1', 'tom-row'), booking('enr-2', 'lea-row'), booking('enr-3', 'gone')],
        error: null,
      },
      persons: {
        data: [
          {
            id: 'tom-row',
            given_name: 'Tom',
            family_name: 'Petit',
            claimed_by_user_id: 'tom-account',
            clubs: null,
          },
          {
            id: 'lea-row',
            given_name: 'Léa',
            family_name: 'Martin',
            claimed_by_user_id: null,
            clubs: null,
          },
        ],
        error: null,
      },
    });

    const roster = await makeService({ service: supabase }).getSessionRoster('sess-1', 'user-1');

    expect(supabase.selects['persons']).toBe(
      'id, given_name, family_name, claimed_by_user_id, clubs ( id, name, abbreviation )',
    );
    // A booking whose roster row is gone is not called a guest: nothing says so.
    expect(roster.map((entry) => [entry.id, entry.guest])).toEqual([
      ['enr-1', false],
      ['enr-2', true],
      ['enr-3', false],
    ]);
  });
});
