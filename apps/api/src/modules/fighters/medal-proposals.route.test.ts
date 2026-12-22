/**
 * `GET /fighters/me/hema-ratings/medal-proposals` over HTTP: who may ask, whose page is read, and how
 * often. No AuthGuard here: production runs it in shadow mode, so the handler itself must refuse.
 */
import { APP_GUARD } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import * as jwt from 'jsonwebtoken';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureHttpApp } from '../../common/http-bootstrap';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { ThrottleHemaMedals } from '../../common/throttling/throttle-hema-medals';
import { throttlerOptions } from '../../common/throttling/throttler-options';
import { RESULTS_PAGE } from '../hema-ratings/hema-ratings-results.fixtures';
import { verifyAccessTokenLocally } from '../supabase/access-token';
import { SupabaseService } from '../supabase/supabase.service';
import { FightersController } from './fighters.controller';
import { FightersService } from './fighters.service';
import { MedalProposalsService } from './medal-proposals.service';
import { FighterMergeService } from './merge.service';

const URL = '/api/v1/fighters/me/hema-ratings/medal-proposals';
const SECRET = 'test-supabase-jwt-secret-at-least-32-characters-long';
const profile = (account: string, number: string | null) => ({
  id: `gp-${account}`,
  claimed_by_user_id: account,
  hema_ratings_id: number,
});

const download = vi.fn(async (_url: string) => new Response(RESULTS_PAGE));
let app: NestFastifyApplication;

const ask = (account: string | null, query = '') =>
  app.inject({
    method: 'GET',
    url: URL + query,
    headers: account
      ? { authorization: `Bearer ${jwt.sign({ sub: account }, SECRET, { expiresIn: 3600 })}` }
      : {},
  });

beforeAll(async () => {
  vi.stubEnv('SUPABASE_JWT_SECRET', SECRET);
  vi.stubGlobal('fetch', download);
  const db = mockSupabase({
    global_persons: {
      rows: [profile('ana', '990001'), profile('ben', '777'), profile('cleo', null)],
    },
    feature_flags: { rows: [] },
    weapon_catalog: { rows: [] },
    registrations: { rows: [] },
  });
  const supabase = {
    service: db.service,
    getAuthUser: async (token: string) => verifyAccessTokenLocally(token, SECRET),
  };
  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot(throttlerOptions)],
    controllers: [FightersController],
    providers: [
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: SupabaseService, useValue: supabase },
      { provide: FightersService, useValue: {} },
      { provide: FighterMergeService, useValue: {} },
      MedalProposalsService,
    ],
  }).compile();
  moduleRef.useLogger(false);
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await configureHttpApp(app, { reportException: () => undefined, requestLog: false });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

beforeEach(() => download.mockClear());

describe('GET /fighters/me/hema-ratings/medal-proposals', () => {
  it('refuses a caller with no login, and downloads nothing', async () => {
    expect((await ask(null)).statusCode).toBe(401);
    expect(download).not.toHaveBeenCalled();
  });

  it('answers the medals of the caller’s own page, whatever the request says', async () => {
    const res = await ask('ben', '?hemaRatingsId=990001&id=gp-ana');
    expect(res.statusCode).toBe(200);
    const { proposals } = res.json<{ proposals: { rank: number }[] }>();
    expect(proposals.length).toBeGreaterThan(0);
    expect(download.mock.calls.map(([url]) => url)).toEqual([
      'https://hemaratings.com/fighters/details/777/',
    ]);
  });

  it('answers a profile with no number with a 409 that names the reason', async () => {
    const res = await ask('cleo');
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'hema_ratings_id_missing' });
    expect(download).not.toHaveBeenCalled();
  });

  it('refuses the sixth call of an hour, and downloads nothing for it', async () => {
    for (let i = 0; i < 5; i++) expect((await ask('ana')).statusCode).toBe(200);
    expect((await ask('ana')).statusCode).toBe(429);
    expect(download).toHaveBeenCalledTimes(5);
  });

  it('carries the throttle mark on its handler', () => {
    const probe = { handler() {} };
    const descriptor = Object.getOwnPropertyDescriptor(probe, 'handler')!;
    ThrottleHemaMedals()(probe, 'handler', descriptor);
    const [mark] = Reflect.getMetadataKeys(probe.handler) as string[];
    expect(Reflect.getMetadata(mark!, FightersController.prototype.myMedalProposals)).toBe(true);
  });
});
