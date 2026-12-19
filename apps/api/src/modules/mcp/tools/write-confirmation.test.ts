import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type * as NodeCrypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { McpCaller } from '../mcp-server';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import {
  CONFIRMATION_TTL_MS,
  confirmationKey,
  openConfirmation,
  sealConfirmation,
} from './write-confirmation';

// The real ciphers, watched: the tag-length pin is seen only in the call's options.
vi.mock('node:crypto', async (importOriginal) => {
  const real = await importOriginal<typeof NodeCrypto>();
  return {
    ...real,
    createCipheriv: vi.fn(real.createCipheriv),
    createDecipheriv: vi.fn(real.createDecipheriv),
  };
});

const key = confirmationKey('secret-one');
const NOW = 1_800_000_000_000;
const caller: McpCaller = {
  userId: '11111111-1111-4111-8111-111111111111',
  email: null,
  clientId: '22222222-2222-4222-8222-222222222222',
};
const payload = {
  kind: 'referee' as const,
  sub: caller.userId,
  cid: caller.clientId,
  matchId: '33333333-3333-4333-8333-333333333333',
  role: 'referee',
  personId: '44444444-4444-4444-8444-444444444444' as string | null,
  prev: '55555555-5555-4555-8555-555555555555' as string | null,
  next: '44444444-4444-4444-8444-444444444444' as string | null,
  codes: ['a', 'b'],
};
const draft = {
  kind: 'draft' as const,
  sub: caller.userId,
  cid: caller.clientId,
  draftId: '77777777-7777-4777-8777-777777777777',
  eventId: '88888888-8888-4888-8888-888888888888',
  updatedAt: '2026-12-18T10:00:00.000Z',
};
const event = {
  kind: 'event' as const,
  sub: caller.userId,
  cid: caller.clientId,
  orgId: '99999999-9999-4999-8999-999999999999',
  name: 'Lyon Open',
  slug: 'lyon-open-2027',
  startDate: '2027-02-13',
  endDate: '2027-02-14',
  city: 'Lyon' as string | null,
  country: null as string | null,
  timezone: 'Europe/Paris',
  eventKind: 'standard' as const,
};

/** Seals an arbitrary plaintext with the real key, to reach the shape checks. */
function sealRaw(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}

describe('write confirmation', () => {
  it('round-trips the payload and sets v and exp', () => {
    const { token, expiresAt } = sealConfirmation(key, payload, NOW);
    expect(expiresAt).toBe(new Date(NOW + CONFIRMATION_TTL_MS).toISOString());
    expect(openConfirmation(key, token, caller, NOW + 1, 'referee')).toEqual({
      ...payload,
      v: 1,
      exp: NOW + CONFIRMATION_TTL_MS,
    });
  });

  it('round-trips a removal (personId null, prev null, nobody after)', () => {
    const removal = { ...payload, personId: null, prev: null, next: null };
    const { token } = sealConfirmation(key, removal, NOW);
    const opened = openConfirmation(key, token, caller, NOW, 'referee');
    expect(opened?.personId).toBeNull();
    expect(opened?.prev).toBeNull();
    expect(opened?.next).toBeNull();
  });

  it('round-trips a removal with who takes the role back', () => {
    const back = '66666666-6666-4666-8666-666666666666';
    const { token } = sealConfirmation(key, { ...payload, personId: null, next: back }, NOW);
    expect(openConfirmation(key, token, caller, NOW, 'referee')?.next).toBe(back);
  });

  it('refuses a payload without who holds the role after', () => {
    const old: Record<string, unknown> = { ...payload, v: 1, exp: NOW + 1000 };
    delete old['next'];
    expect(openConfirmation(key, sealRaw(JSON.stringify(old)), caller, NOW, 'referee')).toBeNull();
  });

  it('refuses a token that is not a string', () => {
    expect(openConfirmation(key, 42, caller, NOW, 'referee')).toBeNull();
    expect(openConfirmation(key, undefined, caller, NOW, 'referee')).toBeNull();
  });

  it('refuses bad base64 and a too-short token', () => {
    expect(openConfirmation(key, '!!!not base64!!!', caller, NOW, 'referee')).toBeNull();
    expect(openConfirmation(key, 'abc', caller, NOW, 'referee')).toBeNull();
    expect(openConfirmation(key, '', caller, NOW, 'referee')).toBeNull();
  });

  it('refuses a token with one byte changed', () => {
    const { token } = sealConfirmation(key, payload, NOW);
    const raw = Buffer.from(token, 'base64url');
    for (const i of [0, 12, 28, raw.length - 1]) {
      const bad = Buffer.from(raw);
      bad[i] = bad[i]! ^ 1;
      expect(openConfirmation(key, bad.toString('base64url'), caller, NOW, 'referee')).toBeNull();
    }
  });

  it('refuses a token sealed with another key', () => {
    const { token } = sealConfirmation(confirmationKey('secret-two'), payload, NOW);
    expect(openConfirmation(key, token, caller, NOW, 'referee')).toBeNull();
  });

  it('refuses a payload of the wrong shape', () => {
    expect(openConfirmation(key, sealRaw('not json'), caller, NOW, 'referee')).toBeNull();
    expect(openConfirmation(key, sealRaw('{"v":1}'), caller, NOW, 'referee')).toBeNull();
  });

  it('refuses a payload with a key it does not know', () => {
    const extra = { ...payload, admin: true } as typeof payload;
    const { token } = sealConfirmation(key, extra, NOW);
    expect(openConfirmation(key, token, caller, NOW, 'referee')).toBeNull();
  });

  it('refuses a payload with a field of the wrong type', () => {
    const good = { ...payload, v: 1, exp: NOW + 1000 };
    expect(
      openConfirmation(key, sealRaw(JSON.stringify(good)), caller, NOW, 'referee'),
    ).not.toBeNull();
    for (const bad of [{ codes: 'own_pool' }, { exp: String(NOW + 1000) }]) {
      const body = JSON.stringify({ ...good, ...bad });
      expect(openConfirmation(key, sealRaw(body), caller, NOW, 'referee')).toBeNull();
    }
  });

  it('pins the 16-byte tag on both ciphers', () => {
    // The token's tag is sliced at a fixed 16 bytes, so no token can hand `setAuthTag` a
    // shorter one: the pin is defence in depth, and only the options show it.
    vi.mocked(createCipheriv).mockClear();
    vi.mocked(createDecipheriv).mockClear();
    const { token } = sealConfirmation(key, payload, NOW);
    expect(openConfirmation(key, token, caller, NOW, 'referee')).not.toBeNull();
    const pin = { authTagLength: 16 };
    expect(vi.mocked(createCipheriv).mock.calls[0]?.[3]).toEqual(pin);
    expect(vi.mocked(createDecipheriv).mock.calls[0]?.[3]).toEqual(pin);
  });

  it('refuses another version', () => {
    const body = JSON.stringify({ ...payload, v: 2, exp: NOW + 1000 });
    expect(openConfirmation(key, sealRaw(body), caller, NOW, 'referee')).toBeNull();
  });

  it('refuses an expired token, at the instant and after', () => {
    const { token } = sealConfirmation(key, payload, NOW);
    expect(
      openConfirmation(key, token, caller, NOW + CONFIRMATION_TTL_MS - 1, 'referee'),
    ).not.toBeNull();
    expect(openConfirmation(key, token, caller, NOW + CONFIRMATION_TTL_MS, 'referee')).toBeNull();
    expect(
      openConfirmation(key, token, caller, NOW + CONFIRMATION_TTL_MS + 1, 'referee'),
    ).toBeNull();
  });

  it('refuses another user', () => {
    const { token } = sealConfirmation(key, payload, NOW);
    expect(
      openConfirmation(key, token, { ...caller, userId: 'someone-else' }, NOW, 'referee'),
    ).toBeNull();
  });

  it('refuses another client', () => {
    const { token } = sealConfirmation(key, payload, NOW);
    expect(
      openConfirmation(key, token, { ...caller, clientId: 'another-client' }, NOW, 'referee'),
    ).toBeNull();
  });

  it('shows no UUID in the token', () => {
    const { token } = sealConfirmation(key, payload, NOW);
    expectNoRawIds({ token });
  });

  it('derives one key per secret', () => {
    expect(confirmationKey('s').equals(confirmationKey('s'))).toBe(true);
    expect(confirmationKey('s').equals(confirmationKey('t'))).toBe(false);
    expect(confirmationKey('s')).toHaveLength(32);
  });
});

describe('a draft confirmation', () => {
  it('round-trips the draft, its Event and the time it was shown', () => {
    const { token } = sealConfirmation(key, draft, NOW);
    expect(openConfirmation(key, token, caller, NOW + 1, 'draft')).toEqual({
      ...draft,
      v: 1,
      exp: NOW + CONFIRMATION_TTL_MS,
    });
    expectNoRawIds({ token });
  });

  it('never opens as a referee swap, and a referee swap never opens as a draft', () => {
    const forDraft = sealConfirmation(key, draft, NOW).token;
    const forSwap = sealConfirmation(key, payload, NOW).token;
    expect(openConfirmation(key, forDraft, caller, NOW, 'draft')).not.toBeNull();
    expect(openConfirmation(key, forDraft, caller, NOW, 'referee')).toBeNull();
    expect(openConfirmation(key, forSwap, caller, NOW, 'referee')).not.toBeNull();
    expect(openConfirmation(key, forSwap, caller, NOW, 'draft')).toBeNull();
  });

  it('refuses a draft payload that carries a referee field, or misses one of its own', () => {
    const good = { ...draft, v: 1, exp: NOW + 1000 };
    expect(
      openConfirmation(key, sealRaw(JSON.stringify(good)), caller, NOW, 'draft'),
    ).not.toBeNull();
    const mixed = JSON.stringify({ ...good, matchId: payload.matchId });
    expect(openConfirmation(key, sealRaw(mixed), caller, NOW, 'draft')).toBeNull();
    const short: Record<string, unknown> = { ...good };
    delete short['updatedAt'];
    expect(openConfirmation(key, sealRaw(JSON.stringify(short)), caller, NOW, 'draft')).toBeNull();
  });

  it('opens for any kind of a list, and for none outside it', () => {
    const forDraft = sealConfirmation(key, draft, NOW).token;
    const forEvent = sealConfirmation(key, event, NOW).token;
    const forSwap = sealConfirmation(key, payload, NOW).token;
    expect(openConfirmation(key, forDraft, caller, NOW, ['draft', 'event'])?.kind).toBe('draft');
    expect(openConfirmation(key, forEvent, caller, NOW, ['draft', 'event'])?.kind).toBe('event');
    expect(openConfirmation(key, forSwap, caller, NOW, ['draft', 'event'])).toBeNull();
    expect(openConfirmation(key, forEvent, caller, NOW, 'draft')).toBeNull();
    expect(openConfirmation(key, forEvent, caller, NOW, 'referee')).toBeNull();
  });

  it('round-trips an Event to create, and refuses one with a field of another kind', () => {
    const { token } = sealConfirmation(key, event, NOW);
    expect(openConfirmation(key, token, caller, NOW, 'event')).toEqual({
      ...event,
      v: 1,
      exp: NOW + CONFIRMATION_TTL_MS,
    });
    expectNoRawIds({ token });
    const mixed = JSON.stringify({ ...event, v: 1, exp: NOW + 1000, draftId: draft.draftId });
    expect(openConfirmation(key, sealRaw(mixed), caller, NOW, 'event')).toBeNull();
    const badKind = JSON.stringify({ ...event, v: 1, exp: NOW + 1000, eventKind: 'real' });
    expect(openConfirmation(key, sealRaw(badKind), caller, NOW, 'event')).toBeNull();
  });

  it('refuses an expired draft token, another person, another app and a changed byte', () => {
    const { token } = sealConfirmation(key, draft, NOW);
    expect(openConfirmation(key, token, caller, NOW + CONFIRMATION_TTL_MS, 'draft')).toBeNull();
    const other = { ...caller, userId: 'someone-else' };
    expect(openConfirmation(key, token, other, NOW, 'draft')).toBeNull();
    const app = { ...caller, clientId: 'another-client' };
    expect(openConfirmation(key, token, app, NOW, 'draft')).toBeNull();
    const raw = Buffer.from(token, 'base64url');
    raw[raw.length - 1] = raw[raw.length - 1]! ^ 1;
    expect(openConfirmation(key, raw.toString('base64url'), caller, NOW, 'draft')).toBeNull();
  });
});
