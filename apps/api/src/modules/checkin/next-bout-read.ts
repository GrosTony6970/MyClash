import type { SupabaseClient } from '@supabase/supabase-js';
import type { NextMatch } from '@myclash/types/checkin-roster';
import { sideKey } from '@myclash/types/side-key';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { liveSeatsOf } from '../teams/team-roster-read';

const BOUT_SELECT =
  'id,scheduled_at,red_registration_id,blue_registration_id,red_team_id,blue_team_id,lices(name),pools(name),phases(tournaments(name))';

/** Who a side stands for: the Persons on it, and the team's name when it is a team. */
interface SideWho {
  personIds: Set<string>;
  teamName: string | null;
}

/**
 * Each Person's soonest scheduled bout (check-in desk), alone or in a team.
 *
 * A bout is the Person's by her Registration, or by her live seat in a team: a Slot holder and a
 * Reserve alike (ruling 1106). Three hops, because `matches` has NO event_id: Person to
 * Registrations (and live seats), then the bouts of those sides. The two kinds of side are read
 * apart, so no `.or()` clause is ever built for an empty id list. Every read is paged by id, so the
 * earliest is picked here by instant (`Date.parse`, not as text: an offset can spell the same
 * moment differently); a tie keeps the first one seen. A refused page throws `PageReadFailed`.
 */
export async function nextMatchesOf(
  db: SupabaseClient,
  personIds: readonly string[],
): Promise<Map<string, NextMatch>> {
  const [regs, seats] = await Promise.all([
    readEveryRowInChunks<string, { id: string; person_id: string }>(personIds, (piece, after) => {
      const query = db
        .from('registrations')
        .select('id,person_id')
        .in('person_id', piece)
        .order('id', { ascending: true });
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    }),
    liveSeatsOf(db, personIds),
  ]);

  const sides = new Map<string, SideWho>();
  for (const reg of regs)
    sides.set(reg.id, { personIds: new Set([reg.person_id]), teamName: null });
  for (const seat of seats) {
    const side = sides.get(seat.teamId) ?? {
      personIds: new Set<string>(),
      teamName: seat.teamName,
    };
    side.personIds.add(seat.personId);
    sides.set(seat.teamId, side);
  }

  const regIds = regs.map((reg) => reg.id);
  const teamIds = [...new Set(seats.map((seat) => seat.teamId))];
  const bouts = [
    ...(await readBouts(db, regIds, 'registration')),
    ...(await readBouts(db, teamIds, 'team')),
  ];
  return indexEarliestByPerson(bouts, sides);
}

function readBouts(
  db: SupabaseClient,
  ids: readonly string[],
  kind: 'registration' | 'team',
): Promise<Array<Record<string, unknown>>> {
  return readEveryRowInChunks<string, Record<string, unknown>>(ids, (piece, after) => {
    const list = piece.join(',');
    const query = db
      .from('matches')
      .select(BOUT_SELECT)
      .eq('status', 'scheduled')
      .not('scheduled_at', 'is', null)
      .or(
        kind === 'registration'
          ? `red_registration_id.in.(${list}),blue_registration_id.in.(${list})`
          : `red_team_id.in.(${list}),blue_team_id.in.(${list})`,
      )
      .order('id', { ascending: true });
    return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
  });
}

function indexEarliestByPerson(
  matches: Array<Record<string, unknown>>,
  sides: Map<string, SideWho>,
): Map<string, NextMatch> {
  const byPerson = new Map<string, NextMatch>();
  for (const match of matches) {
    const keys = [
      sideKey(match['red_registration_id'] as string | null, match['red_team_id'] as string | null),
      sideKey(
        match['blue_registration_id'] as string | null,
        match['blue_team_id'] as string | null,
      ),
    ];
    for (const key of keys) {
      const who = key === null ? undefined : sides.get(key);
      if (!who) continue;
      for (const personId of who.personIds) {
        const held = byPerson.get(personId);
        if (held && Date.parse(held.scheduledAt ?? '') <= Date.parse(String(match['scheduled_at'])))
          continue;
        byPerson.set(personId, {
          scheduledAt: (match['scheduled_at'] as string | null) ?? null,
          liceName: (match['lices'] as { name?: string } | null)?.name ?? null,
          poolName: (match['pools'] as { name?: string } | null)?.name ?? null,
          tournamentName:
            (match['phases'] as { tournaments?: { name?: string } } | null)?.tournaments?.name ??
            null,
          teamName: who.teamName,
        });
      }
    }
  }
  return byPerson;
}
