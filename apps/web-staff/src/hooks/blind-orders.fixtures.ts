/**
 * A blind team bout (slice 5): Lyon (red) against Paris (blue), the Tournament's "Blind line-up"
 * on. Lyon: Anna 1, Ben 2, Chloé 3, Dan a Reserve. Paris: Xavier 1, Yann 2, Zoé 3. The pair the
 * server keeps: Lyon Chloé, Anna, Dan as number 2; Paris Zoé, Xavier, Yann. Place 1 is Chloé (3)
 * against Zoé (3).
 */
import type { DeclaredOrders, DeclaredPlace } from '@myclash/types/lineups';
import type { MatchInfo } from '../components/MatchView';
import { db } from '../offline/db';
import { TEAM_BOUT } from './who-starts.fixtures';

export const LYON = 'team-lyon';
export const PARIS = 'team-paris';

export const BLIND: MatchInfo = {
  ...TEAM_BOUT,
  status: 'scheduled',
  blindLineUp: true,
  redTeam: {
    size: 3,
    members: [
      { teamSlotId: 'slot-anna', position: 1, name: 'Anna' },
      { teamSlotId: 'slot-ben', position: 2, name: 'Ben' },
      { teamSlotId: 'slot-chloe', position: 3, name: 'Chloé' },
      { teamSlotId: 'slot-dan', position: null, name: 'Dan' },
    ],
  },
  blueTeam: {
    size: 3,
    members: [
      { teamSlotId: 'slot-xavier', position: 1, name: 'Xavier' },
      { teamSlotId: 'slot-yann', position: 2, name: 'Yann' },
      { teamSlotId: 'slot-zoe', position: 3, name: 'Zoé' },
    ],
  },
};

/** Every name and Slot row of Lyon, its Reserve's too: none may be in the page between the entries. */
export const LYON_WORDS = [
  'Anna',
  'Ben',
  'Chloé',
  'Dan',
  'slot-anna',
  'slot-ben',
  'slot-chloe',
  'slot-dan',
];

const place = (position: number, teamSlotId: string, name: string): DeclaredPlace => ({
  position,
  teamSlotId,
  name,
  removed: false,
});

export const KEPT_PAIR: DeclaredOrders = {
  clientUuid: 'kept-pair',
  recordedAt: '2026-12-05T09:58:00.000Z',
  teams: [
    {
      teamId: LYON,
      places: [
        place(3, 'slot-chloe', 'Chloé'),
        place(1, 'slot-anna', 'Anna'),
        place(2, 'slot-dan', 'Dan'),
      ],
    },
    {
      teamId: PARIS,
      places: [
        place(3, 'slot-zoe', 'Zoé'),
        place(1, 'slot-xavier', 'Xavier'),
        place(2, 'slot-yann', 'Yann'),
      ],
    },
  ],
};

export const BOUT_WORDS = { label: 'P1', red: 'Lyon', blue: 'Paris' };

/** The bout's queue, in order: `lineup team-lyon 1 3 slot-chloe`, `press start`, `orders skip`. */
export async function queueOf(): Promise<string[]> {
  const rows = await db.outbox.orderBy('id').toArray();
  return rows.map((row) => {
    if (row.kind === 'lineup') {
      const { teamId, turn, position, teamSlotId } = row.lineup!;
      return `lineup ${teamId} ${turn} ${position} ${teamSlotId}`;
    }
    if (row.kind === 'orders')
      return row.orders && 'skip' in row.orders ? 'orders skip' : 'orders pair';
    return `${row.kind} ${row.pressAction ?? row.roundAction}`;
  });
}
