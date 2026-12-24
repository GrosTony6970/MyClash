/** Who is at the table of a piste, for the referee's alerts (`atHand`, `piste-queue.ts`). */
import { describe, expect, it } from 'vitest';
import { at, boutRow } from './alert-at-piste.fixtures';
import { atHand, inPisteOrder } from './piste-queue';
import type { QueueBout } from './read-piste-queue';

describe('whose referees are at the piste now (ruling 1709)', () => {
  type Row = [status: string, planned: string, ended?: string, over?: Record<string, unknown>];
  const idsAt = (time: string, ...rows: Row[]) =>
    atHand(
      inPisteOrder(
        rows.map(([status, planned, ended, over], index) =>
          boutRow(`m${index + 1}`, planned, {
            status,
            ended_at: ended ? at(ended) : null,
            ...over,
          }),
        ) as unknown as QueueBout[],
      ),
      new Date(at(time)),
    ).map((bout) => bout.id);
  const AFAR = { started_at: null, end_reason: 'forfeit' };

  it.each<[string, string, Row[], string[]]>([
    [
      'the bout being fought',
      '10:45',
      [
        ['completed', '10:30', '10:38'],
        ['running', '10:40'],
        ['scheduled', '10:50'],
      ],
      ['m2'],
    ],
    [
      'between two bouts, the one just over',
      '10:40',
      [
        ['completed', '10:30', '10:38'],
        ['scheduled', '10:50'],
      ],
      ['m1'],
    ],
    ['nobody before the first bout', '10:20', [['scheduled', '10:30']], []],
    ['nobody after the last one', '10:40', [['completed', '10:30', '10:38']], []],
    [
      '30 minutes after it ended, still',
      '11:08',
      [
        ['completed', '10:30', '10:38'],
        ['scheduled', '10:50'],
      ],
      ['m1'],
    ],
    [
      'and no more after that',
      '11:09',
      [
        ['completed', '10:30', '10:38'],
        ['scheduled', '10:50'],
      ],
      [],
    ],
    [
      'nobody across a planned break',
      '12:00',
      [
        ['completed', '11:46', '11:55'],
        ['scheduled', '14:00'],
      ],
      [],
    ],
    [
      'a bout forfeited from afar is looked past',
      '10:50',
      [
        ['completed', '10:30', '10:48'],
        ['completed', '10:40', '08:00', AFAR],
        ['scheduled', '10:50'],
      ],
      ['m1'],
    ],
    [
      'a no-show entered at the table is not',
      '10:50',
      [
        ['completed', '10:30', '10:38'],
        ['completed', '10:40', '10:46', AFAR],
        ['scheduled', '10:50'],
      ],
      ['m2'],
    ],
    [
      'nor a result typed by hand',
      '10:50',
      [
        ['completed', '10:40', '10:48', { started_at: null }],
        ['scheduled', '10:50'],
      ],
      ['m1'],
    ],
  ])('%s', (_, time, rows, ids) => {
    expect(idsAt(time, ...rows)).toEqual(ids);
  });
});
