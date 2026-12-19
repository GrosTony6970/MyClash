import { APP_GUARD } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EventReadOnlyGuard } from '../../common/event-readonly/event-readonly.guard';
import { API_GLOBAL_PREFIX, API_GLOBAL_PREFIX_EXCLUDE } from '../../common/global-prefix';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { AssignmentsService } from './assignments.service';
import { RegistrationsController } from './registrations.controller';
import { RegistrationsService } from './registrations.service';

/**
 * No entry after the end (ruling 1051), through the real router and the real Event lock.
 *
 * Lyon's Open is completed. Marc adds Anna to its Longsword Tournament, or to its waiting list: the
 * lock reads the Tournament's Event from the address and refuses, with the code web-admin words
 * (`event_completed`). While the Event runs, the same request passes the lock and meets the
 * door's own checks (here a 401: nobody is signed in).
 */
const DONE = 'aaba08c8-f692-49ac-ace3-45ce2c58ef8a';
const LIVE = 'bbba08c8-f692-49ac-ace3-45ce2c58ef8b';
const DONE_TOURNAMENT = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
const LIVE_TOURNAMENT = 'c2d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
const ANNA = 'd1e2f3a4-b5c6-4d7e-8f9a-0b1c2d3e4f5a';

const database = mockSupabase({
  events: {
    rows: [
      { id: DONE, status: 'completed' },
      { id: LIVE, status: 'running' },
    ],
  },
  tournaments: {
    rows: [
      { id: DONE_TOURNAMENT, event_id: DONE },
      { id: LIVE_TOURNAMENT, event_id: LIVE },
    ],
  },
});

let app: NestFastifyApplication;

async function add(door: 'registrations' | 'waitlist', tournament: string) {
  const res = await app.inject({
    method: 'POST',
    url: `/${API_GLOBAL_PREFIX}/tournaments/${tournament}/${door}`,
    payload: { personId: ANNA },
  });
  return { status: res.statusCode, code: (res.json() as { code?: unknown }).code };
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [RegistrationsController],
    providers: [
      { provide: SupabaseService, useValue: database },
      { provide: RegistrationsService, useValue: {} },
      { provide: AssignmentsService, useValue: {} },
      { provide: OrganizationsService, useValue: {} },
      { provide: APP_GUARD, useClass: EventReadOnlyGuard },
    ],
  }).compile();

  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: API_GLOBAL_PREFIX_EXCLUDE });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
});

describe('a completed Event takes no new entrant', () => {
  it.each(['registrations', 'waitlist'] as const)(
    'refuses POST tournaments/:id/%s on a completed Event, with event_completed',
    async (door) => {
      const answer = await add(door, DONE_TOURNAMENT);
      expect(answer.status).toBe(403);
      expect(JSON.stringify(answer)).toContain('event_completed');
    },
  );

  it.each(['registrations', 'waitlist'] as const)(
    'lets POST tournaments/:id/%s past the lock while the Event runs',
    async (door) => {
      expect((await add(door, LIVE_TOURNAMENT)).status).toBe(401);
    },
  );
});
