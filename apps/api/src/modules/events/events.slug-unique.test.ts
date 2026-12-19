import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { eventSlugCandidates } from './event-slug-free';
import { EventsService } from './events.service';
import { failCall } from '../../common/testing/failing-call';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';

/**
 * An Event's web address is unique across MyClash (ruling 1052). Lyon's club may not take the
 * address of Paris's Event: the public page and Claude look an Event up by its address alone, and
 * two Events of one address broke both pages. Refused with a free suggestion.
 */
const PARIS_OPEN = { id: 'ev-paris', organization_id: 'org-paris', slug: 'open-2027' };
const LYON_CUP = { id: 'ev-cup', organization_id: 'org-lyon', slug: 'lyon-cup' };
const SPRING = {
  id: 'ev-1',
  organization_id: 'org-lyon',
  slug: 'spring-open',
  status: 'draft',
  start_date: '2027-04-10',
  end_date: '2027-04-11',
  event_kind: 'standard',
};
const UNIQUE_SLUG = {
  code: '23505',
  message: 'duplicate key value violates unique constraint "events_slug_key"',
};

function serviceOver(events: SupabaseRow[]) {
  const supabase = mockSupabase({
    events: { rows: events, returning: { id: 'ev-new' } },
    organizations: { rows: [{ id: 'org-lyon', slug: 'lyon-hema' }] },
  });
  const orgs = { assertOrgRole: vi.fn(async () => undefined) };
  const service = Object.assign(Object.create(EventsService.prototype) as object, {
    supabase,
    orgs,
  }) as unknown as EventsService;
  return { service, supabase };
}

const create = (service: EventsService, slug: string) =>
  service.createEvent(
    'org-lyon',
    { name: 'Open', slug, startDate: '2027-02-13', endDate: '2027-02-14' },
    'user-1',
  );

const refusal = (call: Promise<unknown>) =>
  call.then(
    () => null,
    (failure: unknown) => {
      expect(failure).toBeInstanceOf(ConflictException);
      return (failure as ConflictException).getResponse();
    },
  );

describe('createEvent: an address any Event uses', () => {
  it('refuses the address of another club’s Event, with a free suggestion, and writes nothing', async () => {
    const { service, supabase } = serviceOver([PARIS_OPEN]);
    expect(await refusal(create(service, 'open-2027'))).toEqual({
      code: 'event_slug_taken',
      message: 'Another Event already uses the web address "open-2027". Try "open-2027-lyon-hema".',
      suggestion: 'open-2027-lyon-hema',
    });
    expect(writesTo(supabase, 'events')).toEqual([]);
    // The check looks across clubs: by the address alone, never by the club.
    expect(selectsFor(supabase.from, 'events')).toEqual(['id', 'slug']);
    expect(filtersFor(supabase.from, 'events', 'eq')).toEqual([['slug', 'open-2027']]);
    expect(filtersFor(supabase.from, 'events', 'limit')).toEqual([[1]]);
    expect(filtersFor(supabase.from, 'events', 'in')).toEqual([
      ['slug', ['open-2027-lyon-hema', ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `open-2027-${n}`)]],
    ]);
    expect(selectsFor(supabase.from, 'organizations')).toEqual(['slug']);
    expect(filtersFor(supabase.from, 'organizations', 'eq')).toEqual([['id', 'org-lyon']]);
  });

  it('refuses the address of an Event of the same club', async () => {
    const { service } = serviceOver([LYON_CUP]);
    expect(await refusal(create(service, 'lyon-cup'))).toMatchObject({
      code: 'event_slug_taken',
      suggestion: 'lyon-cup-lyon-hema',
    });
  });

  it('suggests the next free one when the club’s is taken too', async () => {
    const taken = { ...LYON_CUP, id: 'ev-2', slug: 'open-2027-lyon-hema' };
    const { service } = serviceOver([PARIS_OPEN, taken]);
    expect(await refusal(create(service, 'open-2027'))).toMatchObject({
      suggestion: 'open-2027-2',
    });
  });

  it('suggests nothing when every candidate is taken', async () => {
    const taken = eventSlugCandidates('open-2027', 'lyon-hema').map((slug, n) => ({
      ...LYON_CUP,
      id: `ev-${n + 2}`,
      slug,
    }));
    const { service } = serviceOver([PARIS_OPEN, ...taken]);
    expect(await refusal(create(service, 'open-2027'))).toEqual({
      code: 'event_slug_taken',
      message: 'Another Event already uses the web address "open-2027".',
      suggestion: null,
    });
  });

  it('creates the Event at a free address', async () => {
    const { service, supabase } = serviceOver([PARIS_OPEN]);
    await expect(create(service, 'lyon-open-2027')).resolves.toMatchObject({ id: 'ev-new' });
    const [write] = writesTo(supabase, 'events');
    expect(write).toMatchObject({
      op: 'insert',
      row: { organization_id: 'org-lyon', slug: 'lyon-open-2027' },
    });
  });

  it('answers the same 409 when another save takes the address between the check and the write', async () => {
    const { service, supabase } = serviceOver([]);
    const made = failCall(supabase.from, {
      table: 'events',
      verb: 'insert',
      answer: { data: null, error: UNIQUE_SLUG },
    });
    expect(await refusal(create(service, 'open-2027'))).toMatchObject({
      code: 'event_slug_taken',
      suggestion: 'open-2027-lyon-hema',
    });
    expect(made()).toBe(true);
  });
});

describe('updateEvent: a new address', () => {
  it('refuses an address another Event uses, and writes nothing', async () => {
    const { service, supabase } = serviceOver([SPRING, PARIS_OPEN]);
    expect(
      await refusal(service.updateEvent('ev-1', { slug: 'open-2027' }, 'user-1')),
    ).toMatchObject({ code: 'event_slug_taken', suggestion: 'open-2027-lyon-hema' });
    expect(writesTo(supabase, 'events')).toEqual([]);
    expect(filtersFor(supabase.from, 'events', 'neq')).toEqual([['id', 'ev-1']]);
  });

  it('takes its own address again: the Event itself does not count', async () => {
    const { service, supabase } = serviceOver([SPRING, PARIS_OPEN]);
    await service.updateEvent('ev-1', { slug: 'spring-open' }, 'user-1');
    const [write] = writesTo(supabase, 'events');
    expect(write).toMatchObject({ op: 'update', row: { slug: 'spring-open' } });
  });

  it('answers the same 409 when another save takes the address before the write', async () => {
    const { service, supabase } = serviceOver([SPRING]);
    const made = failCall(supabase.from, {
      table: 'events',
      verb: 'update',
      answer: { data: null, error: UNIQUE_SLUG },
    });
    expect(
      await refusal(service.updateEvent('ev-1', { slug: 'open-2027' }, 'user-1')),
    ).toMatchObject({ code: 'event_slug_taken', suggestion: 'open-2027-lyon-hema' });
    expect(made()).toBe(true);
  });
});
