import { describe, expect, it, vi } from 'vitest';
import { AdminAuditLogService } from '../modules/admin/admin-audit-log.service';
import { EntityLabelService } from '../modules/entity-label/entity-label.service';
import { FightersService } from '../modules/fighters/fighters.service';
import { OrganizationsService } from '../modules/organizations/organizations.service';
import { mockSupabase } from './testing/supabase-chain';

/**
 * A page that starts past the last row: PostgREST answers a counted read 416 `PGRST103`, and the
 * seeded double does. An old link (`/organisers?offset=48`) or a crawler asks for one. It was read
 * as a fault, a 500 reported to Sentry each time; it is an empty page.
 */
describe('a page past the last row is an empty page', () => {
  it('the organiser directory', async () => {
    const db = mockSupabase({ organizations: { rows: [{ id: 'org-1', status: 'active' }] } });
    const service = new OrganizationsService(db as never, {} as never);

    await expect(service.listPublic({ offset: 48 })).resolves.toEqual({ items: [], total: 0 });
  });

  it("a Fighter's bouts", async () => {
    const registration = {
      id: 'reg-lea',
      'persons.global_person_id': 'gp-lea',
      tournaments: {
        status: 'published',
        events: { id: 'e-1', status: 'published', event_kind: 'standard' },
      },
    };
    const db = mockSupabase({
      global_persons: { rows: [{ id: 'gp-lea', slug: 'lea' }] },
      registrations: { rows: [registration] },
      persons: { rows: [] },
      event_referees: { rows: [] },
      event_instructors: { rows: [] },
      matches: {
        data: null,
        error: { code: 'PGRST103', message: 'Requested range not satisfiable' },
      },
    });
    const service = new FightersService(db as never, {} as never);

    await expect(service.listMatchesPaginated('lea', { limit: 20, offset: 400 })).resolves.toEqual({
      items: [],
      total: 0,
    });
  });

  it('the audit log', async () => {
    const db = mockSupabase({ audit_log: { rows: [{ id: 'log-1', action: 'fighter.merge' }] } });
    const users = { resolveUsers: vi.fn(async () => new Map()) };
    const service = new AdminAuditLogService(
      db as never,
      new EntityLabelService(db as never, users as never),
    );

    await expect(service.list({ page: '9' } as never)).resolves.toMatchObject({
      items: [],
      total: 0,
      page: 9,
      totalPages: 1,
    });
  });
});
