import { vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../../../common/testing/supabase-chain';
import { caller, id, key } from './draft-tools.test-helper';
import { sealConfirmation, type EventConfirmation } from './write-confirmation';

// The harness of `draft_event` and of its Apply: Marie is an admin of Salle Lyon, an editor of
// Lille AMHE; Paris HEMA already holds the address `open-2027` with its Event Paris Open. Every id
// is a uuid, so an answer that leaks one fails `expectNoRawIds`. `createEvent` is a double: the
// create's own checks are `events.slug-unique.test.ts`'s.

export { caller, id, key };
export const LYON = id(2);
export const LILLE = id(10);
export const PARIS = id(11);
export const NEW_EVENT = id(12);

export const world = {
  readOnly: false,
  members: [] as SupabaseRow[],
  events: [] as SupabaseRow[],
};

const member = (organizationId: string, role: string, name: string, slug: string) => ({
  user_id: caller.userId,
  organization_id: organizationId,
  role,
  organizations: { name, slug },
});

export const SALLE_LYON = member(LYON, 'admin', 'Salle Lyon', 'salle-lyon');
export const PARIS_HEMA = member(PARIS, 'owner', 'Paris HEMA', 'paris-hema');
const LILLE_EDITOR = member(LILLE, 'editor', 'Lille AMHE', 'lille-amhe');

/** Paris HEMA's Event at `open-2027`, made by someone else. */
export const PARIS_OPEN: SupabaseRow = {
  id: id(13),
  organization_id: PARIS,
  slug: 'open-2027',
  name: 'Paris Open',
  start_date: '2027-02-13',
  end_date: '2027-02-14',
  city: 'Paris',
  country: 'FR',
  timezone: 'Europe/Paris',
  event_kind: 'standard',
  status: 'published',
  created_by_user_id: id(14),
};

export const createEvent = vi.fn();
export const getClient = vi.fn();

export function resetWorld(): void {
  Object.assign(world, {
    readOnly: false,
    members: [SALLE_LYON, LILLE_EDITOR],
    events: [PARIS_OPEN],
  });
  createEvent.mockReset();
  getClient.mockReset().mockResolvedValue({ data: { client_name: 'Claude' }, error: null });
}

/** The double over `world`, and the deps `draft_event` and `apply_draft` take. */
export function harness() {
  const supabase = mockSupabase({
    feature_flags: { rows: [{ key: 'read_only_mode', enabled: world.readOnly }] },
    organization_members: { rows: world.members },
    organizations: {
      rows: [
        { id: LYON, slug: 'salle-lyon' },
        { id: PARIS, slug: 'paris-hema' },
      ],
    },
    events: { rows: world.events },
    audit_log: { rows: [] },
  });
  const deps = {
    supabase: { service: { ...supabase.service, auth: { admin: { oauth: { getClient } } } } },
    events: { createEvent },
    confirmKey: key,
  } as never;
  return { supabase, deps };
}

/** The Lyon Open as `draft_event` sealed it for Marie. */
export const LYON_OPEN: Omit<EventConfirmation, 'v' | 'exp'> = {
  kind: 'event',
  sub: caller.userId,
  cid: caller.clientId,
  orgId: LYON,
  name: 'Lyon Open',
  slug: 'lyon-open-2027',
  startDate: '2027-02-13',
  endDate: '2027-02-14',
  city: 'Lyon',
  country: 'FR',
  timezone: 'Europe/Paris',
  eventKind: 'standard',
};

export const sealEvent = (over: Partial<typeof LYON_OPEN> = {}, now = Date.now()) =>
  sealConfirmation(key, { ...LYON_OPEN, ...over }, now).token;

/** The row `createEvent` answers for the Lyon Open: every column, ids included. */
export const createdRow = (over: SupabaseRow = {}): SupabaseRow => ({
  id: NEW_EVENT,
  organization_id: LYON,
  slug: 'lyon-open-2027',
  name: 'Lyon Open',
  start_date: '2027-02-13',
  end_date: '2027-02-14',
  city: 'Lyon',
  country: 'FR',
  timezone: 'Europe/Paris',
  public_landing_md: null,
  status: 'draft',
  event_kind: 'standard',
  created_by_user_id: caller.userId,
  ...over,
});
