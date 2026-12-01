import { describe, expect, it } from 'vitest';
import { createProtestSchema } from './protests.dto';

const base = {
  clientUuid: 'a0000000-0000-4000-8000-000000000001',
  sequence: 1,
  occurredAt: '2026-11-25T10:00:00Z',
};
const REGISTRATION = 'c0000000-0000-4000-8000-00000000000a';
const TEAM = 'd0000000-0000-4000-8000-00000000000a';

describe('createProtestSchema: a protest names exactly one side', () => {
  it('takes a Registration, or a team', () => {
    expect(createProtestSchema.safeParse({ ...base, registrationId: REGISTRATION }).success).toBe(
      true,
    );
    expect(createProtestSchema.safeParse({ ...base, teamId: TEAM }).success).toBe(true);
  });

  it('refuses both, and neither', () => {
    expect(
      createProtestSchema.safeParse({ ...base, registrationId: REGISTRATION, teamId: TEAM })
        .success,
    ).toBe(false);
    expect(createProtestSchema.safeParse(base).success).toBe(false);
  });

  // Rulings 1184 and 1196: a pad of before sends no stamp, and a number no team has is cleared by
  // the service, never a 400.
  it('takes a stamp beside its one side, or none, and adds no key to a body with none', () => {
    const body = { ...base, teamId: TEAM };
    expect(Object.keys(createProtestSchema.parse(body)).sort()).toEqual(Object.keys(body).sort());
    for (const stamp of [
      { teamSlotId: REGISTRATION, position: 1 },
      { teamSlotId: null, position: 11 },
      null,
    ]) {
      expect(createProtestSchema.parse({ ...body, stamp })).toEqual({ ...body, stamp });
      // A stamp names no side.
      expect(createProtestSchema.safeParse({ ...base, stamp }).success).toBe(false);
      const both = { ...body, registrationId: REGISTRATION, stamp };
      expect(createProtestSchema.safeParse(both).success).toBe(false);
    }
  });

  it('refuses a stamp of another shape', () => {
    for (const stamp of [{ position: 1 }, { teamSlotId: 'anna', position: 1 }, 1]) {
      expect(createProtestSchema.safeParse({ ...base, teamId: TEAM, stamp }).success).toBe(false);
    }
  });
});
