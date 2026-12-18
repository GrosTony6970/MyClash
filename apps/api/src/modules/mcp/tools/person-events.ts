import {
  byLiveThenNewest,
  type MyEvent,
  type MyEventInfo,
  type MyEventRefereeOf,
  type MyEventWorkshopTeaching,
} from '../../me/me-events.service';
import type { McpCaller, McpToolDeps } from '../mcp-server';

export type RoleWord = 'fighter' | 'referee' | 'instructor' | 'workshop participant' | 'organiser';

/** Each role flag of the personal space, as the word a person would use. */
const ROLE_WORDS: readonly (readonly [keyof MyEvent['roles'], RoleWord])[] = [
  ['isCompetitor', 'fighter'],
  ['isReferee', 'referee'],
  ['isInstructor', 'instructor'],
  ['isWorkshopParticipant', 'workshop participant'],
];

/** One Event of the person, for `whoami` and `my_events`. Its Tournaments carry no id. */
export interface PersonEvent {
  event: MyEventInfo;
  roles: RoleWord[];
  tournaments: {
    name: string;
    slug: string;
    weapon: string | null;
    registered: boolean;
    poolName: string | null;
    team: { name: string; position: number | null } | null;
  }[];
  refereeOf: MyEventRefereeOf[];
  workshopsTeaching: MyEventWorkshopTeaching[];
}

/**
 * The person's Events: the personal space's list (`listMyEvents`) and the Events of each club
 * where she is an editor or above (`listOrganisedEvents`, ruling 1044), one entry per Event. An
 * Event in both keeps its personal entry and gains "organiser"; one found only among those she
 * organises lists every Tournament, none marked hers. A test Event is always such an Event: the
 * personal list never holds one, so her own entries and duties there are not known here
 * (`my_schedule` shows them). The one owner of the merge: `whoami` and `my_events` both read it.
 */
export async function personEvents(caller: McpCaller, deps: McpToolDeps): Promise<PersonEvent[]> {
  const [mine, organised] = await Promise.all([
    deps.meEvents.listMyEvents({ userId: caller.userId, staff: null }),
    deps.meEvents.listOrganisedEvents(caller.userId),
  ]);
  const byEvent = new Map<string, PersonEvent>(
    mine.map((entry) => [
      entry.event.id,
      {
        event: entry.event,
        roles: ROLE_WORDS.filter(([flag]) => entry.roles[flag]).map(([, word]) => word),
        tournaments: entry.tournaments.map((t) => ({
          name: t.name,
          slug: t.slug,
          weapon: t.weapon,
          registered: t.registered,
          poolName: t.poolName,
          // Name and seat only: the team's id is a raw id a model has no use for.
          team: t.team ? { name: t.team.name, position: t.team.position } : null,
        })),
        refereeOf: entry.refereeOf,
        workshopsTeaching: entry.workshopsTeaching,
      },
    ]),
  );
  for (const { event, tournaments } of organised) {
    const known = byEvent.get(event.id);
    if (known) {
      known.roles.push('organiser');
      continue;
    }
    byEvent.set(event.id, {
      event,
      roles: ['organiser'],
      tournaments: tournaments.map((t) => ({
        name: t.name,
        slug: t.slug,
        weapon: t.weapon,
        registered: false,
        poolName: null,
        team: null,
      })),
      refereeOf: [],
      workshopsTeaching: [],
    });
  }
  return [...byEvent.values()].sort((a, b) => byLiveThenNewest(a.event, b.event));
}
