import { describe, expect, it } from 'vitest';
import { createScoreCorrectionSchema } from './score-corrections.dto';

const base = {
  clientUuid: 'a0000000-0000-4000-8000-000000000001',
  sequence: 1,
  registrationId: 'c0000000-0000-4000-8000-00000000000a',
  occurredAt: '2026-12-30T10:00:00Z',
};
const takes = (over: object) => createScoreCorrectionSchema.safeParse({ ...base, ...over }).success;

describe('createScoreCorrectionSchema', () => {
  it('takes whole points from -100 to 100, and never 0', () => {
    expect([-101, -100, -1, 0, 1, 100, 101, 1.5].map((points) => takes({ points }))).toEqual([
      false,
      true,
      true,
      false,
      true,
      true,
      false,
      false,
    ]);
    expect(takes({})).toBe(false);
  });

  it('names exactly one side', () => {
    const teamId = 'd0000000-0000-4000-8000-00000000000a';
    expect(takes({ points: 1, teamId })).toBe(false);
    expect(takes({ points: 1, registrationId: undefined })).toBe(false);
    expect(takes({ points: 1, registrationId: undefined, teamId })).toBe(true);
  });

  it('takes no free text: the public reads the table', () => {
    expect(takes({ points: 1, reason: 'He was wrong' })).toBe(false);
  });
});
