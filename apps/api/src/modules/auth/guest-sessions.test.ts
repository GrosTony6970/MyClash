import { describe, it, expect, beforeEach } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { GuestJwtService } from './guest-jwt.service';

// ── GuestJwtService tests ─────────────────────────────────────────────────────

describe('GuestJwtService', () => {
  let service: GuestJwtService;

  beforeEach(() => {
    service = new GuestJwtService({
      getOrThrow: () => 'test-guest-secret-at-least-32-chars-long',
    } as never);
  });

  it('signs and verifies a valid token', () => {
    const expiresAt = new Date(Date.now() + 3600 * 1000);
    const token = service.sign(
      { sub: 'session-1', person_id: 'person-1', event_id: 'event-1', type: 'guest' },
      expiresAt,
    );
    const payload = service.verify(token);
    expect(payload.person_id).toBe('person-1');
    expect(payload.event_id).toBe('event-1');
    expect(payload.type).toBe('guest');
    expect(payload.sub).toBe('session-1');
  });

  it('throws UnauthorizedException for an invalid token', () => {
    expect(() => service.verify('not.a.valid.token')).toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException for an expired token', () => {
    // Sign with 1ms expiry
    const expiresAt = new Date(Date.now() + 1);
    const token = service.sign(
      { sub: 'session-1', person_id: 'person-1', event_id: 'event-1', type: 'guest' },
      expiresAt,
    );
    // Wait for expiry
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(() => service.verify(token)).toThrow(UnauthorizedException);
        resolve();
      }, 10);
    });
  });

  it('uses a DIFFERENT secret from Supabase JWT (no cross-escalation)', () => {
    const supabaseSecret = 'supabase-jwt-secret-different-from-guest';
    const guestService = new GuestJwtService({
      getOrThrow: () => 'guest-only-secret-completely-different',
    } as never);

    const expiresAt = new Date(Date.now() + 3600 * 1000);
    const guestToken = guestService.sign(
      { sub: 'session-1', person_id: 'person-1', event_id: 'event-1', type: 'guest' },
      expiresAt,
    );

    // A service using the Supabase secret cannot verify the guest token
    const supabaseService = new GuestJwtService({
      getOrThrow: () => supabaseSecret,
    } as never);

    expect(() => supabaseService.verify(guestToken)).toThrow(UnauthorizedException);
  });

  // Old-code review A2 and A3: a token was a guest's by its secret alone, with any algorithm.
  const SECRET = 'test-guest-secret-at-least-32-chars-long';
  const claims = { sub: 'session-1', person_id: 'person-1', event_id: 'event-1' };

  it('refuses to start with an empty secret, a blank line in .env', () => {
    expect(() => new GuestJwtService({ getOrThrow: () => ' ' } as never)).toThrow(
      /MYCLASH_GUEST_JWT_SECRET is empty/,
    );
  });

  it('refuses a token of another type signed with the same secret', () => {
    const token = jwt.sign({ ...claims, type: 'staff' }, SECRET, { expiresIn: 3600 });
    expect(() => service.verify(token)).toThrow(UnauthorizedException);
  });

  it('refuses a token signed with another algorithm than HS256', () => {
    const token = jwt.sign({ ...claims, type: 'guest' }, SECRET, {
      algorithm: 'HS384',
      expiresIn: 3600,
    });
    expect(() => service.verify(token)).toThrow(UnauthorizedException);
  });
});
