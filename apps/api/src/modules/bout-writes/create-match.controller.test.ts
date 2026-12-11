/**
 * `POST phases/:phaseId/matches`, a bout made by hand, moved to the one caller of the Pool writers
 * (slice 9, ruling 1375). The route pins the phase in the path, checks the caller manages it, and
 * hands the write to `BoutWritesService` with the caller it resolved: the out entrants' follow
 * runs as that organiser. Its checks are pinned by `matches-authz.test.ts` too.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { BoutWritesMatchesController } from './bout-writes.controller';

const PHASE = '55555555-5555-4555-8555-555555555555';
const OTHER = '77777777-7777-4777-8777-777777777777';
const ADMIN = 'a0000000-0000-4000-8000-000000000001';
const DTO = { phaseId: PHASE, redRegistrationId: 'anna', blueRegistrationId: 'ben' };

const db = mockSupabase({
  phases: { rows: [{ id: PHASE, tournaments: { event_id: 'e-1' } }] },
  events: { rows: [{ id: 'e-1', organization_id: 'org-1' }] },
});
const orgs = { assertOrgRole: vi.fn(async () => undefined) };
const boutWrites = { createMatch: vi.fn(async () => ({ id: 'm-new', outFollowFailed: false })) };
const supabase = { service: db.service, getAuthUser: vi.fn(async () => ({ id: ADMIN })) };
const req = { headers: { authorization: 'Bearer token' } } as never;
const controller = new BoutWritesMatchesController(
  boutWrites as never,
  supabase as never,
  orgs as never,
);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST phases/:phaseId/matches', () => {
  it("checks the path's phase, then writes as the caller it resolved", async () => {
    const answer = await controller.createMatch(PHASE, DTO as never, req);

    expect(answer).toEqual({ id: 'm-new', outFollowFailed: false });
    expect(selectsFor(db.from, 'phases')).toEqual(['tournaments!inner(event_id)']);
    expect(filtersFor(db.from, 'phases', 'eq')).toEqual([['id', PHASE]]);
    // The Event's managers: its club's editors and up (`MANAGE_EVENT_ROLE`), as before the move.
    expect(orgs.assertOrgRole.mock.calls).toEqual([['org-1', ADMIN, 'editor']]);
    expect(boutWrites.createMatch.mock.calls).toEqual([[DTO, ADMIN]]);
  });

  it('refuses a body naming another phase than the path, before any read', async () => {
    await expect(controller.createMatch(OTHER, DTO as never, req)).rejects.toThrow(
      new BadRequestException('phaseId in the body must match the phase in the path'),
    );
    expect(db.from).not.toHaveBeenCalled();
    expect(boutWrites.createMatch).not.toHaveBeenCalled();
  });

  it('refuses a caller who does not manage the phase, and writes nothing', async () => {
    orgs.assertOrgRole.mockRejectedValueOnce(new ForbiddenException('Requires admin'));

    await expect(controller.createMatch(PHASE, DTO as never, req)).rejects.toThrow(
      ForbiddenException,
    );
    expect(boutWrites.createMatch).not.toHaveBeenCalled();
  });
});
