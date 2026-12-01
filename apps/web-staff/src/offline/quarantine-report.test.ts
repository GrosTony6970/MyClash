import { SEQUENCE_TAKEN_CODE } from '@myclash/types/sequence-taken';
import { describe, expect, it } from 'vitest';
import {
  classifyQuarantineReason,
  summariseQuarantine,
  type QuarantinedForReport,
} from './quarantine-report';

function held(overrides: Partial<QuarantinedForReport> = {}): QuarantinedForReport {
  return { rejectedReason: 'HTTP 400', rejectedAt: 1_700_000_000_000, ...overrides };
}

describe('classifyQuarantineReason', () => {
  it.each([
    // Of a row an older build held: these refusals carry a code now.
    ['Match is already completed', 'match_closed'],
    ['Round already closed', 'match_closed'],
    // Of a row an older build held: the API answers `sequence_taken` now.
    ['duplicate sequence for this match', 'sequence'],
    ['Validation failed', 'validation'],
    ['invalid exchange type', 'validation'],
  ] as const)('maps %j to %s', (reason, code) => {
    expect(classifyQuarantineReason(reason)).toBe(code);
  });

  it('buckets unrecognised text to other rather than guessing', () => {
    expect(classifyQuarantineReason('HTTP 400')).toBe('other');
    expect(classifyQuarantineReason('')).toBe('other');
  });

  // Ruling 1148: the API's fixed sentence for a taken number holds no word to match.
  it('reads a taken number by its code, whatever its words', () => {
    const words = "Another entry already holds this number on the bout's sheet.";
    expect(classifyQuarantineReason(words, SEQUENCE_TAKEN_CODE)).toBe('sequence');
    expect(classifyQuarantineReason(words)).toBe('other');
  });

  // The API's real answer to a queued press (`late-press.ts`): it says neither "already
  // completed" nor "already closed".
  it('reads bout_completed as a match that is over, whatever its words', () => {
    const [code, words] = [
      'bout_completed',
      'This bout is completed. A clock press sent late does not re-open it.',
    ];
    expect(classifyQuarantineReason(words, code)).toBe('match_closed');
    expect(classifyQuarantineReason('HTTP 409', code)).toBe('match_closed');
    expect(classifyQuarantineReason(words)).toBe('other');
    expect(
      summariseQuarantine([held({ rejectedReason: words, rejectedCode: code })]).reasonCodes,
    ).toEqual(['match_closed']);
  });

  // Of these three the match is in play: the debrief's "bout already over" is not true of one held.
  it.each([
    ['round_awaits_advance', 'Round ended — start the next round before the clock'],
    ['round_not_open', 'Round 1 is not the open round of the bout'],
    ['round_not_waiting', 'The bout does not wait for round 2 to start'],
  ])('leaves %s unmapped: its match is not over', (code, words) => {
    expect(classifyQuarantineReason(words, code)).toBe('other');
    expect(
      summariseQuarantine([held({ rejectedReason: words, rejectedCode: code })]).reasonCodes,
    ).toEqual(['other']);
  });

  it.each(['event_results_frozen', 'match_locked', 'clock_press_too_old', 'constructor'])(
    'leaves %s unmapped: an honest unknown',
    (code) => {
      expect(classifyQuarantineReason('HTTP 409', code)).toBe('other');
    },
  );

  it('keeps the words of a refusal of another code', () => {
    expect(classifyQuarantineReason('Round already closed', 'BAD_REQUEST')).toBe('match_closed');
    expect(classifyQuarantineReason('The database refused this request.', 'database_refused')).toBe(
      'other',
    );
  });
});

describe('summariseQuarantine', () => {
  it('summarises an empty store rather than returning nothing', () => {
    // The report doubles as a heartbeat: a device that only spoke up when
    // something was wrong would make silence and health indistinguishable.
    expect(summariseQuarantine([])).toEqual({
      quarantinedCount: 0,
      reasonCodes: [],
      oldestQuarantinedAt: null,
    });
  });

  it('counts held exchanges and dedupes their codes', () => {
    const summary = summariseQuarantine([
      held({ rejectedReason: 'Match is already completed' }),
      held({ rejectedReason: 'Round already closed' }),
      held({ rejectedReason: 'Validation failed' }),
    ]);
    expect(summary.quarantinedCount).toBe(3);
    expect(summary.reasonCodes).toEqual(['match_closed', 'validation']);
  });

  it('reports a held taken number as a sequence collision', () => {
    const summary = summariseQuarantine([
      held({ rejectedReason: 'English of the API', rejectedCode: SEQUENCE_TAKEN_CODE }),
    ]);
    expect(summary.reasonCodes).toEqual(['sequence']);
  });

  it('reports the OLDEST rejection, whatever order the entries arrive in', () => {
    const summary = summariseQuarantine([
      held({ rejectedAt: 1_700_000_500_000 }),
      held({ rejectedAt: 1_700_000_100_000 }),
      held({ rejectedAt: 1_700_000_900_000 }),
    ]);
    expect(summary.oldestQuarantinedAt).toBe(new Date(1_700_000_100_000).toISOString());
  });

  it('never carries the server message off the device', () => {
    // A 400 body can embed the offending value; the repo is public.
    const summary = summariseQuarantine([
      held({ rejectedReason: 'Key (email)=(someone@example.com) already exists' }),
    ]);
    expect(JSON.stringify(summary)).not.toContain('someone@example.com');
  });
});
