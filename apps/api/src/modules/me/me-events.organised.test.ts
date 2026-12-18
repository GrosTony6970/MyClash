import { describe, expect, it, vi } from 'vitest';
import { MeEventsService } from './me-events.service';

/**
 * Ruling 1044: Claude lists the Events of each club where the caller is an editor or above, test
 * Events included. The Supabase mocks ignore projections and filters, so each test asserts the
 * select string and the filter arguments of its own table's chain.
 */
type Chain = Promise<unknown> & Record<string, ReturnType<typeof vi.fn>>;
function q(result: unknown): Chain {
  const promise = Promise.resolve(result) as Chain;
  for (const m of ['select', 'eq', 'in', 'order']) {
    promise[m] = vi.fn(() => promise);
  }
  return promise;
}

const EVENT = (over: Record<string, unknown> = {}) => ({
  id: 'e-1',
  slug: 'paris-open-2027',
  name: 'Paris Open 2027',
  start_date: '2027-03-01',
  end_date: '2027-03-02',
  status: 'published',
  timezone: 'Europe/Paris',
  event_kind: 'standard',
  photo_mode: 'live',
  ...over,
});
const FAILED = { data: null, error: { message: 'boom' } };

/** One chain per table, so a test reads back what was asked of each. */
function serviceWith(answers: Record<string, unknown>) {
  const chains = new Map<string, Chain>();
  const from = vi.fn((table: string) => {
    const chain = q(answers[table] ?? { data: [], error: null });
    chains.set(table, chain);
    return chain;
  });
  const service = new MeEventsService({ service: { from } } as never, {} as never, {} as never);
  return { service, from, chain: (table: string) => chains.get(table)! };
}

const MEMBER = { data: [{ organization_id: 'org-1' }, { organization_id: 'org-2' }], error: null };

describe('MeEventsService.listOrganisedEvents (ruling 1044)', () => {
  it('reads the clubs where she is an editor, an admin or an owner', async () => {
    const { service, chain } = serviceWith({ organization_members: MEMBER });
    await service.listOrganisedEvents('user-1');
    const members = chain('organization_members');
    expect(members['select']).toHaveBeenCalledWith('organization_id');
    expect(members['eq']).toHaveBeenCalledWith('user_id', 'user-1');
    expect(members['in']).toHaveBeenCalledWith('role', ['editor', 'admin', 'owner']);
  });

  it('reads every Event of those clubs', async () => {
    const { service, chain } = serviceWith({
      organization_members: MEMBER,
      events: { data: [EVENT()], error: null },
    });
    await service.listOrganisedEvents('user-1');
    const events = chain('events');
    expect(events['select']).toHaveBeenCalledWith(
      'id, slug, name, start_date, end_date, status, timezone, event_kind, photo_mode',
    );
    expect(events['in']).toHaveBeenCalledWith('organization_id', ['org-1', 'org-2']);
    expect(chain('tournaments')['in']).toHaveBeenCalledWith('event_id', ['e-1']);
  });

  it('lists a test Event of her club, with kind "test", and each Event its own Tournaments', async () => {
    const { service } = serviceWith({
      organization_members: MEMBER,
      events: {
        data: [EVENT(), EVENT({ id: 'e-test', slug: 'dry-run', event_kind: 'test' })],
        error: null,
      },
      tournaments: {
        data: [
          { id: 't-1', event_id: 'e-1', slug: 'longsword', name: 'Longsword', weapon: 'longsword' },
          { id: 't-2', event_id: 'e-test', slug: 'sabre', name: 'Sabre', weapon: null },
        ],
        error: null,
      },
    });
    const listed = await service.listOrganisedEvents('user-1');
    const test = listed.find((entry) => entry.event.slug === 'dry-run');
    expect(test?.event.kind).toBe('test');
    expect(test?.tournaments).toEqual([{ slug: 'sabre', name: 'Sabre', weapon: null }]);
    expect(listed.find((entry) => entry.event.id === 'e-1')?.tournaments).toEqual([
      { slug: 'longsword', name: 'Longsword', weapon: 'longsword' },
    ]);
  });

  it('gives nothing, and reads no Event, when she is an editor of no club', async () => {
    const { service, from } = serviceWith({ organization_members: { data: [], error: null } });
    await expect(service.listOrganisedEvents('user-1')).resolves.toEqual([]);
    expect(from).not.toHaveBeenCalledWith('events');
  });

  it.each(['organization_members', 'events', 'tournaments'])(
    'fails, never lists nothing, when the read of %s fails',
    async (table) => {
      const { service } = serviceWith({
        organization_members: MEMBER,
        events: { data: [EVENT()], error: null },
        [table]: FAILED,
      });
      await expect(service.listOrganisedEvents('user-1')).rejects.toThrow('boom');
    },
  );

  it('lists the live Events first, then the newest start', async () => {
    const { service } = serviceWith({
      organization_members: MEMBER,
      events: {
        data: [
          EVENT({
            id: 'old-done',
            slug: 'old-done',
            status: 'completed',
            start_date: '2025-01-01',
          }),
          EVENT({ id: 'live-old', slug: 'live-old', status: 'running', start_date: '2026-01-01' }),
          EVENT({
            id: 'new-done',
            slug: 'new-done',
            status: 'completed',
            start_date: '2027-09-01',
          }),
          EVENT({
            id: 'live-new',
            slug: 'live-new',
            status: 'published',
            start_date: '2027-05-01',
          }),
        ],
        error: null,
      },
    });
    const listed = await service.listOrganisedEvents('user-1');
    expect(listed.map((entry) => entry.event.slug)).toEqual([
      'live-new',
      'live-old',
      'new-done',
      'old-done',
    ]);
  });
});
