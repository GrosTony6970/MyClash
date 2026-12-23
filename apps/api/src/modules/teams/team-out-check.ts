import { databaseFailed } from '../../common/database-failed';
import { boutsForfeitedOnceBack, boutsPutBackBy, boutsUnfoughtBy } from '../matches/out-bouts';
import type { SupabaseService } from '../supabase/supabase.service';
import { bracketHoldsTeams } from './composition/refresh';
import { liveStatusRecords, outOpponentTeams, teamSideOf, type TeamOut } from './team-out';
import { pressEnds, type Press, type PressEnds } from './team-out-ends';
import type { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';

/**
 * What a press on "Take out" or "Bring back" will do, read before it (ruling 1080): the
 * counts of the words an organiser says yes to. No rule is here: which Matches a status forfeits, and
 * which come back, is `matches/out-bouts.ts`, which the press asks too. A Match written between the count
 * and the press moves the count; the caller compares them again before it presses.
 */

type Client = SupabaseService['service'];

/** The database, and who completes a Tournament: asked what the press will end. */
export interface CheckDeps {
  db: Client;
  completion: Pick<TournamentCompletionService, 'completesOnce'>;
}

/** Take out, as it will be. */
export interface OutCheck {
  name: string;
  /** The unfought Pool Matches it forfeits, in every round drawn so far. */
  forfeits: number;
  /** The Matches of the bracket that name the team and are not over: they stay (ruling 1340). */
  bracketLeft: number;
  /** What the last of those forfeits ends. */
  ends: PressEnds;
  /** `bracket`, and it holds teams already: it is filled again, and one can take the seat of another. */
  fillsAgain: boolean;
}

/** Bring back, as it will be. */
export interface BackCheck {
  name: string;
  /** The forfeits taken back: what the press answers as `broughtBack`. */
  broughtBack: number;
  /** Of those, the ones that put no Match back: in play, fought again, or a reserve's since. */
  putNothingBack: number;
  /**
   * The Matches forfeited again at once, as their other team is out: what the press answers as
   * `forfeited`. A prediction: the press reads the Matches once they are back.
   */
  forfeitedAgain: number;
  /** What the last of them ends. */
  ends: PressEnds;
  /** As in `OutCheck`: Lyon is back, its last Match is forfeited again, and it can have its seat again. */
  fillsAgain: boolean;
  /**
   * The bracket holds teams, and the press does not fill it: the team is not put in it (Call 86), or
   * still has the seat it had, as nothing empties it when a team goes out (ruling 1340). Null: neither.
   */
  bracketStays: 'withTeam' | 'withoutTeam' | null;
}

/** The Matches of a bracket of the Tournament that name the team and are not over. */
async function bracketMatchesLeft(db: Client, team: TeamOut): Promise<number> {
  const phases = await db
    .from('phases')
    .select('id')
    .eq('tournament_id', team.tournamentId)
    .in('type', ['single_elim', 'double_elim']);
  if (phases.error) throw databaseFailed('the read of phases', phases.error);
  const ids = ((phases.data ?? []) as Array<{ id: string }>).map((phase) => phase.id);
  if (ids.length === 0) return 0;
  const { data, error } = await db
    .from('matches')
    .select('id')
    .in('phase_id', ids)
    .in('status', ['scheduled', 'running', 'paused'])
    .or(`red_team_id.eq.${team.id},blue_team_id.eq.${team.id}`);
  if (error) throw databaseFailed('the read of matches', error);
  return (data ?? []).length;
}

/** What the press ends, and what comes of a bracket that holds teams already. */
async function endsOf(deps: CheckDeps, { tournamentId }: TeamOut, press: Press) {
  const ends = await pressEnds(deps, tournamentId, press);
  const holds = await bracketHoldsTeams(deps.db, tournamentId);
  const fills = ends === 'bracket';
  return { ends, fillsAgain: holds && fills, stays: holds && !fills };
}

export async function outCheckOf(deps: CheckDeps, team: TeamOut): Promise<OutCheck> {
  const { db } = deps;
  // The team goes out now, so no Match was put back by hand since: the press forfeits them all.
  const [unfought, bracketLeft] = await Promise.all([
    boutsUnfoughtBy(db, teamSideOf(team)),
    bracketMatchesLeft(db, team),
  ]);
  const forfeited = new Set(unfought.map((bout) => bout['id'] as string));
  const { ends, fillsAgain } = await endsOf(deps, team, { forfeited });
  return { name: team.name, forfeits: forfeited.size, bracketLeft, ends, fillsAgain };
}

export async function backCheckOf(deps: CheckDeps, team: TeamOut): Promise<BackCheck> {
  const { db } = deps;
  const records = await liveStatusRecords(db, team);
  const putBack = await boutsPutBackBy(db, records);
  // One Match once: two other teams that are out can both be on one left unfought, and the first
  // forfeits it.
  const forfeitedAgain = new Set<string>();
  for (const opponent of await outOpponentTeams(db, team.id, putBack)) {
    const bouts = await boutsForfeitedOnceBack(db, teamSideOf(opponent), opponent.facing);
    for (const id of bouts) forfeitedAgain.add(id);
  }
  const press = { forfeited: forfeitedAgain, putBack: new Set(putBack) };
  const { ends, fillsAgain, stays } = await endsOf(deps, team, press);
  const seated = stays && (await bracketHoldsTeams(db, team.tournamentId, team.id));
  const inIt = seated ? 'withTeam' : 'withoutTeam';
  return {
    name: team.name,
    broughtBack: records.length,
    putNothingBack: records.length - putBack.length,
    forfeitedAgain: forfeitedAgain.size,
    ends,
    fillsAgain,
    bracketStays: stays ? inIt : null,
  };
}
