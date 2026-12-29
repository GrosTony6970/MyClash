import { describe, expect, it } from 'vitest';
import { ListAuditLogQueryDto } from './dto/admin-audit-log.dto';
import { ListPlatformLogQueryDto } from './dto/admin-platform-log.dto';
import { logWindow } from './log-days';

describe('logWindow', () => {
  it('covers the whole of the one day chosen in both boxes', () => {
    expect(logWindow({ from: '2026-12-25', to: '2026-12-25', timezone: 'UTC' })).toEqual({
      since: '2026-12-25T00:00:00.000Z',
      before: '2026-12-26T00:00:00.000Z',
    });
  });

  it("reads the days on the reader's clock", () => {
    expect(
      logWindow({ from: '2026-12-25', to: '2026-12-25', timezone: 'America/New_York' }),
    ).toEqual({ since: '2026-12-25T05:00:00.000Z', before: '2026-12-26T05:00:00.000Z' });
  });

  it('gives the 25-hour day its 25 hours', () => {
    expect(logWindow({ from: '2026-10-25', to: '2026-10-25', timezone: 'Europe/Paris' })).toEqual({
      since: '2026-10-24T22:00:00.000Z',
      before: '2026-10-25T23:00:00.000Z',
    });
  });

  it('leaves an empty box open', () => {
    expect(logWindow({})).toEqual({ since: null, before: null });
    expect(logWindow({ to: '2026-12-31' })).toEqual({
      since: null,
      before: '2027-01-01T00:00:00.000Z',
    });
  });
});

describe.each([
  ['the Audit log', ListAuditLogQueryDto],
  ['the Platform log', ListPlatformLogQueryDto],
])('the query of %s', (_name, dto) => {
  const accepts = (query: Record<string, string>) => dto.schema.safeParse(query).success;

  it('takes real days and a real zone', () => {
    expect(accepts({ from: '2026-12-25', to: '2026-12-25', timezone: 'Europe/Paris' })).toBe(true);
    expect(accepts({})).toBe(true);
  });

  // The database refused such a day later on, and the Platform log then read as empty.
  it.each<Record<string, string>>([
    { to: '2026-02-30' },
    { from: 'December 2026' },
    { to: '0000-01-01' },
  ])('refuses %o', (query) => {
    expect(accepts(query)).toBe(false);
  });

  it('refuses a zone that is not one', () => {
    expect(accepts({ to: '2026-12-25', timezone: 'Paris time' })).toBe(false);
  });
});
