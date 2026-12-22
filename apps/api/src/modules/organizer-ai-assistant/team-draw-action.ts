/**
 * team-draw-action.ts — `draw_teams`, Claude's draft of a Team draw (slice S9; rulings 1078, 1080.10). Marie
 * says "draw the other 18 people at random". The draft says how many people, how many teams and of what size,
 * and who is drawn, by name; MyClash deals after her yes, and answers the teams it made.
 *
 * The owner is its own pre-check (`checkDraw`): at random it answers counts alone; by rating (the order of
 * the Teams tab) the teams too. Apply asks the same again and compares the two whole, so a rating that moves
 * somebody is "ask again".
 *
 * The write is all or nothing. What it made is read AFTER it, so that read can fail while the teams stand:
 * the report then says that they are made and could not be read (`made: null`), and never that Apply stopped.
 * The report is stored nowhere: it names people in the answer alone, and the women rule names nobody.
 */
import { Logger } from '@nestjs/common';
import type { DraftReport, ReportedTeam } from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { HttpException } from '@nestjs/common';
import { logReason } from '../../common/log-reason';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { shownName } from '../persons/person-by-name';
import { readablePerson } from './draft-report';
import { ownerRefusal } from './pool-round-action';
import type { RowKind, RowOwners } from './row-actions';
import { drawFaults, type DrawDraft, type DrawLanguage, type DrawOrder } from './team-draw-draft';
import { drawRefusal } from './team-draw-words';
import { teamsGroundMisfit, teamsWritten } from './team-kinds';
import { personOf, ruleOf } from './teams-save-build';
import { readableRule } from './teams-save-draft';
import { readTeamsGround, type TeamsGround } from './teams-save-ground';

type Action = Record<string, unknown>;

const logger = new Logger('TeamDrawDraft');

export interface DrawAsk {
  personIds: readonly string[];
  order: DrawOrder;
  language: DrawLanguage;
}

/** The profiles on the referee list of the Event. */
async function readReferees(db: SupabaseClient, eventId: string): Promise<Set<string>> {
  const rows = await readEveryRowOfListOrFault<{ id: string; person_id: string }>(
    'the read of event_referees',
    [eventId],
    (piece) => db.from('event_referees').select('id, person_id').in('event_id', piece),
  );
  return new Set(rows.map((row) => row.person_id));
}

const byName = (a: { name?: string; club?: string | null }, b: typeof a) =>
  (a.name ?? '').localeCompare(b.name ?? '') || (a.club ?? '').localeCompare(b.club ?? '');

/** The people of the draw in name order, and whether each is on the referee list. */
async function drawnPeople(
  db: SupabaseClient,
  eventId: string,
  ground: TeamsGround,
  personIds: readonly string[],
): Promise<DrawDraft['people']> {
  const referees = await readReferees(db, eventId);
  return [...personIds]
    .sort()
    .map((id) => {
      const profile = ground.profiles.get(id);
      return { ...personOf(ground, id), referee: profile ? referees.has(profile) : null };
    })
    .sort(byName);
}

/** The `draw_teams` action of what is asked, on the Tournament as it is now, or why there is none. */
export async function drawTeamsAction(
  {
    db,
    owners,
    eventId,
  }: { db: SupabaseClient; owners: Pick<RowOwners, 'teamDraw'>; eventId: string },
  ground: TeamsGround,
  { personIds, order, language }: DrawAsk,
): Promise<{ action: Action } | { refusal: string }> {
  const { id, name, hasRules } = ground.tournament;
  try {
    const { byRating, ...counts } = await owners.teamDraw.checkDraw(id, personIds, order);
    const named = (one: string) => personOf(ground, one);
    const action: DrawDraft = {
      kind: 'draw_teams',
      tournamentId: id,
      name,
      order,
      language,
      size: counts.size,
      teams: counts.teams,
      leftOut: counts.leftOver,
      people: await drawnPeople(db, eventId, ground, personIds),
      hasRules,
      byRating: byRating && {
        dealt: byRating.order,
        unrated: byRating.unrated,
        teams: byRating.teams.map((team) => team.map(named)),
        leftOut: byRating.leftOver.map(named),
      },
    };
    return { action };
  } catch (error) {
    const refusal = ownerRefusal(error);
    const words =
      refusal &&
      drawRefusal(ground, refusal.code, (error as HttpException).getResponse() as Action);
    if (!words) throw error;
    return { refusal: words };
  }
}

/** The teams a draw made, read back; null when that read fails: they are made all the same. */
async function madeTeams(
  db: SupabaseClient,
  owners: RowOwners,
  eventId: string,
  tournamentId: string,
  teamIds: readonly string[],
): Promise<ReportedTeam[] | null> {
  try {
    const ground = await readTeamsGround(db, owners, eventId, tournamentId);
    if (!ground) return null;
    return teamIds.flatMap((id) => {
      const team = ground.teams.find((one) => one.id === id);
      if (!team) return [];
      const holders = new Map(team.members.map((one) => [one.position, one.personId]));
      return {
        team: shownName(team.name) ?? undefined,
        seats: Array.from({ length: team.size }, (_, at) => {
          const holder = holders.get(at + 1);
          return { seat: at + 1, person: holder ? readablePerson(personOf(ground, holder)) : null };
        }),
        rules: (team.composition?.findings ?? [])
          .filter(({ status }) => status !== 'meets')
          .map((found) => readableRule(ruleOf(ground, found, false))),
      };
    });
  } catch (error) {
    logger.warn(`The teams of a draw were made and not read back (${logReason(error)})`);
    return null;
  }
}

async function drawTeams(
  owners: RowOwners,
  eventId: string,
  actorUserId: string,
  { tournamentId, people, language, byRating }: DrawDraft,
  db: SupabaseClient,
): Promise<DraftReport> {
  const personIds = byRating?.dealt ?? people.map(({ personId }) => personId);
  const mode = byRating ? 'order' : 'random';
  const drawn = await teamsWritten(() =>
    owners.teamDraw.draw(tournamentId, { personIds, mode, locale: language }, actorUserId),
  );
  const { teamIds, leftOver, ratingsNotRead } = drawn;
  return {
    ...{ done: [], skipped: [], notSaved: [] },
    teams: {
      made: await madeTeams(db, owners, eventId, tournamentId, teamIds),
      leftOut: leftOver
        .flatMap((id) => people.filter((one) => one.personId === id))
        .map((one) => readablePerson(one)),
      ratingsNotRead,
    },
  };
}

export const DRAW_TEAMS: RowKind = {
  faults: drawFaults,
  misfit: (db, eventId, action, owners) => {
    const { people, order, language } = action as DrawDraft;
    const personIds = people.map(({ personId }) => personId);
    return teamsGroundMisfit(db, eventId, action, owners, (ground) =>
      drawTeamsAction({ db, owners, eventId }, ground, { personIds, order, language }),
    );
  },
  apply: (owners, eventId, actorUserId, action, db) =>
    drawTeams(owners, eventId, actorUserId, action as DrawDraft, db),
};
