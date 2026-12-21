/**
 * pool-crew-draft.ts — `draft_pool_crew`, Claude's draft of the referees of one Pool (slice S8; rulings
 * 1049, 1050, 1063.5). Marie says "Marc is director of Pool 3, and Anna takes the table". The tool saves
 * ONE draft and answers it in words with a confirmation (`saveDraft`); her "yes" is `apply_draft`.
 *
 * The order: the draft gate; the Tournament and its Pool by name; the roles of its places and the people
 * of the referee list, every problem said at once; then the referee board, which decides
 * (`pool-crew-action.ts`): an Impossible place refuses in the checker's words, a Discouraged one is in
 * the draft.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { databaseFailed } from '../../../common/database-failed';
import { fold } from '../../../common/fold';
import { isOver } from '../../../common/live-status';
import {
  crewAction,
  placeWords,
  type CrewAsk,
} from '../../organizer-ai-assistant/pool-crew-action';
import { MAX_PLACES_PER_DRAFT } from '../../organizer-ai-assistant/pool-crew-draft';
import {
  readRosterGround,
  type RosterGround,
} from '../../organizer-ai-assistant/referee-roster-ground';
import { readTournamentToEnter } from '../../organizer-ai-assistant/registrations-add-action';
import {
  peopleByName,
  personWords,
  shownName,
  type AskedPerson,
  type PeopleProblemKind,
} from '../../persons/person-by-name';
import type { RefereeSkill } from '../../referees/event-skills';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  draftGate,
  saveDraft,
  TOURNAMENT_DRAFT_NEXT,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { noTournamentRefusal, readableTournamentIn } from './readable-event';

export interface AskedPlace {
  role: string;
  /** Null: the place is cleared. */
  referee: AskedPerson | null;
}

export interface DraftPoolCrewArgs {
  event: string;
  tournament: string;
  pool: string;
  places: AskedPlace[];
}

const CHANGED: McpRefusal = { refusal: 'The Event changed just now. Ask again.' };

/** The Tournament's one Pool of this name, or why there is none; its Pools are named. */
async function poolByName(
  deps: McpToolDeps,
  tournamentId: string,
  asked: string,
): Promise<{ id: string; name: string } | McpRefusal> {
  const { data, error } = await deps.supabase.service
    .from('pools')
    .select('id, name, sort_order, phases!inner(tournament_id)')
    .eq('phases.tournament_id', tournamentId)
    .order('sort_order');
  if (error) throw databaseFailed('the read of pools', error);
  const pools = (data ?? []) as unknown as { id: string; name: string }[];
  const named = pools.filter(({ name }) => fold(name.trim()) === fold(asked.trim()));
  if (named.length === 1) return named[0]!;
  if (named.length > 1) {
    return {
      refusal: `Several Pools here have the name ${shownName(asked) ?? 'you gave'}: set their referees on the Referees page of MyClash.`,
    };
  }
  const names = pools.map(({ name }) => shownName(name)).filter((name) => name !== null);
  return {
    refusal:
      names.length === 0
        ? 'This Tournament has no Pool yet.'
        : `No Pool "${shownName(asked) ?? 'of that name'}" here. Its Pools: ${names.join(', ')}.`,
  };
}

/** What to do about each problem of a name: it is looked for on the referee list. */
const ADVICE: Readonly<Record<PeopleProblemKind, string>> = {
  missing: 'Put them on it first with draft_referee_roster, or correct the name.',
  otherClub: 'Ask again with that club, or give no club.',
  several: 'Say which one with `club`.',
  twins: 'Set them on the Referees page of MyClash.',
  hidden: 'Set them on the Referees page of MyClash.',
};

const once = (words: readonly string[]): string => [...new Set(words)].join(', ');
const twiceIn = (words: readonly string[]): string[] =>
  words.filter((word, index) => words.indexOf(word) !== index);

/** One sentence about whoever has a problem; none when nobody has. */
const say = (who: readonly string[], words: (all: string) => string): string[] =>
  who.length === 0 ? [] : [words(once(who))];

/** The role of a place by its name; null when no place has it, or two. */
function roleNamed(roles: readonly RefereeSkill[], asked: string): RefereeSkill | null {
  const named = roles.filter(({ name }) => fold(name.trim()) === fold(asked.trim()));
  return named.length === 1 ? named[0]! : null;
}

/**
 * The role of an asked place: one a place of the Pools takes; for a clear, any role of the Event too, whose
 * place may have been taken out in Staffing with somebody left in it (controller ruling K5).
 */
const roleAsked = (
  roles: readonly RefereeSkill[],
  skills: readonly RefereeSkill[],
  place: AskedPlace,
): RefereeSkill | null =>
  roleNamed(roles, place.role) ?? (place.referee === null ? roleNamed(skills, place.role) : null);

/** The places as the board takes them, and everything wrong with how they are named. */
function placesOf(
  ground: RosterGround,
  { roles, slots }: { roles: readonly RefereeSkill[]; slots: readonly string[][] },
  { places }: DraftPoolCrewArgs,
  eventName: string,
): { asked: CrewAsk['places']; faults: string[] } {
  const { people, problems } = peopleByName(
    ground.roster,
    places.map(({ referee }) => referee),
    `on the referee list of ${eventName}`,
    ({ id }) => ground.listed.has(id),
  );
  const asked: CrewAsk['places'] = [];
  const unknown: string[] = [];
  const unskilled: string[] = [];
  places.forEach((place, index) => {
    const role = roleAsked(roles, ground.skills, place);
    if (!role) unknown.push(shownName(place.role.trim()) ?? 'a role that cannot be shown');
    const person = people[index] ?? null;
    if (!role || (place.referee && !person)) return;
    const has = person && ground.held.get(person.id)?.some(({ id }) => id === role.id);
    if (person && !has) unskilled.push(`${personWords(person)} (${role.name})`);
    asked.push({ role, personId: person?.id ?? null });
  });
  const nameOf = new Map(roles.map(({ id, name }) => [id, name]));
  const whole = [...new Set(slots.map((slot) => placeWords(slot, nameOf)))].filter(Boolean);
  const rolesTwice = twiceIn(asked.map(({ role }) => role.name));
  const peopleTwice = twiceIn(people.flatMap((one) => (one ? [personWords(one)] : [])));
  return {
    asked,
    faults: [
      ...say(
        unknown,
        (all) =>
          `No place for ${all} in the Pools of this Tournament. They have: ${whole.join(', ')}.`,
      ),
      ...problems.map(({ kind, words }) => `${words} ${ADVICE[kind]}`),
      ...say(
        unskilled,
        (all) => `Without that role at the Event: ${all}. Give it first with draft_referee_roster.`,
      ),
      ...say(rolesTwice, (all) => `Given twice: ${all}. Give each role once.`),
      ...say(
        peopleTwice,
        (all) => `In two places: ${all}. Give each person one place of the Pool.`,
      ),
    ],
  };
}

/** The Tournament, by its web address; one that is over refuses. */
async function crewTournament(
  gate: { event: Parameters<typeof readableTournamentIn>[0] },
  tournamentSlug: string,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<{ id: string } | McpRefusal> {
  const found = await readableTournamentIn(gate.event, tournamentSlug, caller, deps);
  if (isRefusal(found)) return found;
  const db = deps.supabase.service;
  const now = await readTournamentToEnter(db, gate.event.id, found.tournamentId);
  if (!now) return noTournamentRefusal(tournamentSlug, gate.event);
  if (isOver(now.status)) {
    return {
      refusal: 'This Tournament has ended or been archived: its referees no longer change.',
    };
  }
  return { id: now.id };
}

/** `draft_pool_crew`: the referees of one Pool, place by place, as one draft. */
export async function draftPoolCrew(
  args: DraftPoolCrewArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { event } = gate;
  const tournament = await crewTournament(gate, args.tournament, caller, deps);
  if (isRefusal(tournament)) return tournament;
  const pool = await poolByName(deps, tournament.id, args.pool);
  if (isRefusal(pool)) return pool;
  const { refereeBoard, qualifications } = deps;
  const db = deps.supabase.service;
  const [ground, { roles, places }] = await Promise.all([
    readRosterGround(db, { qualifications }, event.id),
    refereeBoard.getPoolMatchRoleConfig(tournament.id),
  ]);
  const pools = {
    roles: roles.map(({ id, displayName }) => ({ id, name: displayName })),
    slots: places,
  };
  const { asked, faults } = placesOf(ground, pools, args, event.name);
  if (faults.length > 0) return { refusal: faults.join(' ') };
  const built = await crewAction({ db, owners: { refereeBoard }, eventId: event.id }, ground, {
    tournamentId: tournament.id,
    poolId: pool.id,
    places: asked,
  });
  if ('gone' in built) return CHANGED;
  if ('refusals' in built) {
    return { refusal: built.refusals.map(({ message }) => message).join(' ') };
  }
  if ((built.action['places'] as unknown[]).length === 0) {
    return {
      refusal: `Nothing to change: the referees of ${shownName(pool.name) ?? 'this Pool'} are so already.`,
    };
  }
  return saveDraft(gate, [built.action], caller, deps);
}

const referee = z.object({
  name: z.string().min(1).max(200),
  club: z.string().max(300).optional(),
});
const place = z.object({ role: z.string().min(1).max(100), referee: referee.nullable() });

export function registerPoolCrewDraft(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_pool_crew',
    {
      description:
        "Draft the referees of ONE Pool of a Tournament. `event` is the Event's web address and " +
        "`tournament` the Tournament's (event_info); `pool` the Pool's name (find_matches). `places` is 1 " +
        'to 6 of `{ role, referee }`, each role and each person once: `role` the name of a place of its ' +
        'Pools (event_referees gives the names; a place that takes "Déclarant or Assesseur" is one ' +
        'place: give one of its roles), `referee` `{ name, club? }` of somebody on the referee ' +
        'list who has that role, or null to leave the place with nobody. With null, `role` may also be a ' +
        'role of the Event whose place was taken out of the Pools in Staffing: whoever was left in it is ' +
        'taken off. A place you do not name stays as ' +
        'it is. Tell the person, place by place, in the order given: who takes it (`referee`), who goes ' +
        'and from how many bouts (`leaving`); `own`, the bouts the referee is left out of because they ' +
        'fight there, and who keeps the place on each (`keeps`; empty: nobody); `nobodyOn`, the bouts ' +
        'where nobody is left; and each of the `warnings`, in its `words`: their yes goes over exactly ' +
        'those. Each place is judged with the ones before it in it, so when two people of the Pool swap ' +
        'their places, the first one shows that they hold two roles: that is true only until the second ' +
        'one is written, so say it so. `unchanged`: places that are so ' +
        'already. A `notice` says that MyClash cannot check a team of this Pool; say it too, it blocks ' +
        'nothing. Somebody given with a `club` (null: no club) shares their name with another person: say ' +
        'the club. Refused: a referee who fights, referees or teaches at that time, or is not available ' +
        'then; somebody who is not on the referee list or has not the role (draft_referee_roster); a Pool ' +
        'that has started, or whose places share a role: those are set in MyClash; and while the referees ' +
        'are locked. One Pool at a time: draft the next one after their yes. After the yes, `report.crew` ' +
        'says which places are `set`, and which are `notSet`: offer a new draft for those.' +
        TOURNAMENT_DRAFT_NEXT,
      inputSchema: {
        event: slug,
        tournament: slug,
        pool: z.string().min(1).max(200),
        places: z
          .array(place)
          .min(1)
          .max(MAX_PLACES_PER_DRAFT, `At most ${MAX_PLACES_PER_DRAFT} places in one draft.`),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_pool_crew', () => draftPoolCrew(input, caller, deps)),
  );
}
