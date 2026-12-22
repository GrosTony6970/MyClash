import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { StaffJwtService } from './staff-jwt.service';

describe('StaffJwtService', () => {
  it('signs and verifies staff-only session tokens', () => {
    const service = new StaffJwtService(
      new ConfigService({ MYCLASH_STAFF_JWT_SECRET: 'test-staff-secret' }),
    );

    const pca = '2026-12-19T10:00:00.7+00:00';
    const token = service.sign(
      { sub: 'staff-1', event_id: 'event-1', type: 'staff', pca },
      new Date(Date.now() + 60_000),
    );

    expect(service.verify(token)).toMatchObject({
      sub: 'staff-1',
      event_id: 'event-1',
      type: 'staff',
      pca,
    });
  });

  it('rejects tokens signed for another purpose', () => {
    const service = new StaffJwtService(
      new ConfigService({ MYCLASH_STAFF_JWT_SECRET: 'test-staff-secret' }),
    );
    const token = service.sign(
      { sub: 'staff-1', event_id: 'event-1', type: 'staff', pca: 'pin-1' },
      new Date(Date.now() + 60_000),
    );
    const otherService = new StaffJwtService(
      new ConfigService({ MYCLASH_STAFF_JWT_SECRET: 'other-secret' }),
    );

    expect(() => otherService.verify(token)).toThrow(UnauthorizedException);
  });

  // Old-code review A1: outside production the service fell back to a secret written in this
  // public repo, so anyone could sign a scorekeeper session for such an API.
  describe('refuses to start', () => {
    // ConfigService also reads process.env: a secret exported in the shell must not hide a fault.
    beforeEach(() => vi.stubEnv('MYCLASH_STAFF_JWT_SECRET', undefined));
    afterEach(() => vi.unstubAllEnvs());

    it.each(['development', 'production'])('without its secret, NODE_ENV %s', (nodeEnv) => {
      const config = new ConfigService({ NODE_ENV: nodeEnv });
      expect(() => new StaffJwtService(config)).toThrow(/MYCLASH_STAFF_JWT_SECRET/);
    });

    it('with an empty secret, a blank line in .env', () => {
      const config = new ConfigService({ MYCLASH_STAFF_JWT_SECRET: '  ' });
      expect(() => new StaffJwtService(config)).toThrow(/MYCLASH_STAFF_JWT_SECRET is empty/);
    });
  });

  // A3, and "another purpose" by type rather than by secret.
  const SECRET = 'test-staff-secret';
  const service = () =>
    new StaffJwtService(new ConfigService({ MYCLASH_STAFF_JWT_SECRET: SECRET }));
  const claims = { sub: 'staff-1', event_id: 'event-1', pca: 'pin-1' };

  it('refuses a token of another type signed with the same secret', () => {
    const token = jwt.sign({ ...claims, type: 'guest' }, SECRET, { expiresIn: 60 });
    expect(() => service().verify(token)).toThrow(UnauthorizedException);
  });

  it('refuses a token signed with another algorithm than HS256', () => {
    const token = jwt.sign({ ...claims, type: 'staff' }, SECRET, {
      algorithm: 'HS512',
      expiresIn: 60,
    });
    expect(() => service().verify(token)).toThrow(UnauthorizedException);
  });
});
