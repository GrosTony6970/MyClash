import { describe, expect, it } from 'vitest';
import { PasswordLoginDto } from './password-login.dto';
import { RequestMagicLinkDto } from './request-magic-link.dto';

/**
 * The password sign-in and the magic-link doors took a password and an address of any length
 * (old-code review A5). They now cap them as `public-auth.dto.ts` does: an address of 254
 * characters at most, a password of 256, and a redirect path of 2048.
 */
const longAddress = `${'a'.repeat(250)}@x.fr`; // 255 characters
const fullAddress = `${'a'.repeat(249)}@x.fr`; // 254 characters
const password = (n: number) => 'p'.repeat(n);

describe('the sign-in doors cap what they read', () => {
  it('a password sign-in takes 254, 256 and 2048, and refuses one more of each', () => {
    const parse = (body: object) =>
      PasswordLoginDto.schema.safeParse({ email: 'lea@example.test', password: 'secret', ...body });

    expect(parse({}).success).toBe(true);
    expect(parse({ password: password(256) }).success).toBe(true);
    expect(parse({ password: password(257) }).success).toBe(false);
    expect(parse({ email: fullAddress }).success).toBe(true);
    expect(parse({ email: longAddress }).success).toBe(false);
    expect(parse({ redirectTo: `/${'r'.repeat(2047)}` }).success).toBe(true);
    expect(parse({ redirectTo: `/${'r'.repeat(2048)}` }).success).toBe(false);
  });

  it('a magic link refuses an address over 254 and a redirect over 2048', () => {
    const parse = (body: object) =>
      RequestMagicLinkDto.schema.safeParse({ email: 'lea@example.test', type: 'login', ...body });

    expect(parse({}).success).toBe(true);
    expect(parse({ email: longAddress }).success).toBe(false);
    expect(parse({ redirectTo: `/${'r'.repeat(2048)}` }).success).toBe(false);
  });
});
