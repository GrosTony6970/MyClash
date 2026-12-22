import { Controller, Get, Post } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import * as jwt from 'jsonwebtoken';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { trustOneLocalProxy } from '../trust-proxy';
import { ThrottleFightBookScan } from './throttle-fightbook-scan';
import { ThrottleHemaMedals } from './throttle-hema-medals';
import { HEMA_MEDALS_THROTTLE } from './throttle-profiles';
import { throttlerOptions } from './throttler-options';

/**
 * Five looks at one's own HEMA Ratings page an hour, per account: each downloads the whole page.
 * Its own bucket, so it takes nothing from another door of the same account.
 */
const SECRET = 'test-supabase-jwt-secret-at-least-32-characters-long';
const login = (account: string) => jwt.sign({ sub: account }, SECRET, { expiresIn: 3600 });

@Controller('t')
class ProbeController {
  @Get('medals')
  @ThrottleHemaMedals()
  medals(): { ok: true } {
    return { ok: true };
  }

  @Get('unmarked')
  unmarked(): { ok: true } {
    return { ok: true };
  }

  @Post('scan')
  @ThrottleFightBookScan()
  scan(): { ok: true } {
    return { ok: true };
  }
}

let app: NestFastifyApplication;
const ORIGINAL = process.env.SUPABASE_JWT_SECRET;
let source = 0;

/** Each request comes from another address, so only the account can be what is counted. */
async function send(method: 'GET' | 'POST', url: string, token: string | null) {
  source += 1;
  const res = await app.inject({
    method,
    url,
    headers: {
      'x-forwarded-for': `10.45.${Math.floor(source / 250)}.${source % 250}`,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  return res.statusCode;
}
const look = (token: string | null) => send('GET', '/t/medals', token);

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot(throttlerOptions)],
    controllers: [ProbeController],
    providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
  }).compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter({ trustProxy: trustOneLocalProxy }),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
});

beforeEach(() => {
  process.env.SUPABASE_JWT_SECRET = SECRET;
});

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.SUPABASE_JWT_SECRET;
  else process.env.SUPABASE_JWT_SECRET = ORIGINAL;
});

describe('hema-medals throttler (wired)', () => {
  it('is five an hour', () => {
    expect(HEMA_MEDALS_THROTTLE).toEqual({ limit: 5, ttl: 3_600_000 });
  });

  it('refuses the sixth look of one account, each from another address', async () => {
    const ana = login('ana-looks');
    for (let i = 0; i < 5; i++) expect(await look(ana)).toBe(200);
    expect(await look(ana)).toBe(429);
  });

  it('leaves another account, and another route, alone', async () => {
    const noisy = login('noisy-looks');
    for (let i = 0; i < 6; i++) await look(noisy);
    expect(await look(login('ben-looks'))).toBe(200);
    expect(await send('GET', '/t/unmarked', noisy)).toBe(200);
    expect(await send('POST', '/t/scan', noisy)).toBe(201);
  });

  it('does not put the looks with no login in one bucket', async () => {
    for (let i = 0; i < 7; i++) expect(await look(null)).toBe(200);
  });
});
