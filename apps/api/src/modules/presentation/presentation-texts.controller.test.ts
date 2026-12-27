import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventReadOnlyGuard } from '../../common/event-readonly/event-readonly.guard';
import { API_GLOBAL_PREFIX } from '../../common/global-prefix';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { ZodOrClassValidationPipe } from '../../common/zod-or-class-validation.pipe';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { PresentationTextsController } from './presentation-texts.controller';
import { PresentationTextsService } from './presentation-texts.service';

/**
 * The two doors of the organiser's texts (ruling 1825), over HTTP with the real role check, the real
 * body check and the real archived-Event lock: who may read the list and change a text, which body is
 * refused, and that an archived Event takes no change.
 */
const OPEN = '11111111-1111-4111-8111-111111111111';
const ARCHIVED = '22222222-2222-4222-8222-222222222222';
/** Anna is at the open Event, Bruno at the archived one. */
const ANNA = '33333333-3333-4333-8333-333333333333';
const BRUNO = '44444444-4444-4444-8444-444444444444';
const NOBODY = '55555555-5555-4555-8555-555555555555';

const texts = {
  list: vi.fn(async () => [{ personId: ANNA }]),
  choose: vi.fn(async () => undefined),
};
let app: NestFastifyApplication;

beforeEach(async () => {
  vi.clearAllMocks();
  const member = (user_id: string, role: string, organization_id = 'org-a') => ({
    organization_id,
    user_id,
    role,
  });
  const db = mockSupabase({
    events: {
      rows: [
        { id: OPEN, organization_id: 'org-a', status: 'running' },
        { id: ARCHIVED, organization_id: 'org-a', status: 'archived' },
      ],
    },
    persons: {
      rows: [
        { id: ANNA, event_id: OPEN },
        { id: BRUNO, event_id: ARCHIVED },
      ],
    },
    organization_members: {
      rows: [
        member('u-editor', 'editor'),
        member('u-reader', 'read_only'),
        // An owner elsewhere: a role read of the wrong club would let this account in.
        member('u-reader', 'owner', 'org-b'),
        member('u-elsewhere', 'owner', 'org-b'),
      ],
    },
    platform_roles: { rows: [] },
  });
  // The token IS the user id here.
  const supabase = { ...db, getAuthUser: async (token: string) => ({ id: token }) };
  const moduleRef = await Test.createTestingModule({
    controllers: [PresentationTextsController],
    providers: [
      { provide: SupabaseService, useValue: supabase },
      { provide: OrganizationsService, useValue: new OrganizationsService(db as never) },
      { provide: PresentationTextsService, useValue: texts },
      { provide: APP_GUARD, useClass: EventReadOnlyGuard },
      { provide: APP_PIPE, useValue: new ZodOrClassValidationPipe() },
    ],
  }).compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.setGlobalPrefix(API_GLOBAL_PREFIX);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});
afterEach(() => app.close());

async function send(method: 'GET' | 'PUT', path: string, user?: string, payload?: object) {
  const answer = await app.inject({
    method,
    url: `/${API_GLOBAL_PREFIX}/${path}`,
    headers: user ? { authorization: `Bearer ${user}` } : {},
    ...(payload ? { payload } : {}),
  });
  return answer.statusCode;
}
const read = (user?: string, event = OPEN) =>
  send('GET', `events/${event}/presentation-texts`, user);
const put = (body: object, user: string | undefined = 'u-editor', person = ANNA) =>
  send('PUT', `persons/${person}/presentation-text`, user, body);

describe('GET events/:eventId/presentation-texts', () => {
  it('answers who may edit the Event', async () => {
    expect(await read('u-editor')).toBe(200);
    expect(texts.list.mock.calls).toEqual([[OPEN]]);
  });

  it('is still read once the Event is archived', async () => {
    expect(await read('u-editor', ARCHIVED)).toBe(200);
  });

  it.each([
    ['nobody signed in', undefined, 401],
    ['a member who only reads', 'u-reader', 403],
    ['an owner of another club', 'u-elsewhere', 403],
  ])('refuses %s, and reads nothing', async (_name, user, status) => {
    expect(await read(user)).toBe(status);
    expect(texts.list).not.toHaveBeenCalled();
  });
});

describe('PUT persons/:id/presentation-text', () => {
  it.each([
    [{ source: 'profile' }, { source: 'profile' }],
    [{ source: 'hidden' }, { source: 'hidden' }],
    [
      { source: 'event', text: '  Champion 2025. ' },
      { source: 'event', text: 'Champion 2025.' },
    ],
    [
      { source: 'event', text: 'a'.repeat(80) },
      { source: 'event', text: 'a'.repeat(80) },
    ],
  ])('takes %j', async (body, handed) => {
    expect(await put(body)).toBe(204);
    expect(texts.choose.mock.calls).toEqual([[ANNA, handed, 'u-editor']]);
  });

  it.each<[string, object]>([
    ['81 characters', { source: 'event', text: 'a'.repeat(81) }],
    ['a line break', { source: 'event', text: 'a\nb' }],
    // "Hide" is the press that shows none.
    ['an empty text', { source: 'event', text: '  ' }],
    ['no text', { source: 'event' }],
    ['a text with "Hide"', { source: 'hidden', text: 'a' }],
    ['another source', { source: 'club' }],
    ['no source', { text: 'a' }],
  ])('refuses %s: a 400, and writes nothing', async (_name, body) => {
    expect(await put(body)).toBe(400);
    expect(texts.choose).not.toHaveBeenCalled();
  });

  it('refuses an archived Event, and writes nothing', async () => {
    expect(await put({ source: 'hidden' }, 'u-editor', BRUNO)).toBe(403);
    expect(texts.choose).not.toHaveBeenCalled();
  });

  it.each([
    ['nobody signed in', '', ANNA, 401],
    ['a member who only reads', 'u-reader', ANNA, 403],
    ['an owner of another club', 'u-elsewhere', ANNA, 403],
    ['a Person nobody knows', 'u-editor', NOBODY, 404],
  ])('refuses %s, and writes nothing', async (_name, user, person, status) => {
    expect(await put({ source: 'hidden' }, user, person)).toBe(status);
    expect(texts.choose).not.toHaveBeenCalled();
  });
});
