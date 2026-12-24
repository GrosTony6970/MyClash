import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import type { ForfeitRulesInForce } from '@myclash/types/forfeit-rules';
import type { TeamOutAnswer, TeamOutStatus } from '@myclash/types/team-out';
// Value imports ON PURPOSE: `import type` erases the DI metadata of a required parameter.
import { ClockService } from '../matches/clock.service';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { ScoringService } from '../matches/scoring.service';
import { MatchCompletionService } from '../phases/match-completion.service';
import { SupabaseService } from '../supabase/supabase.service';
import { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';
import type { BoutDeps } from '../matches/fighter-bouts';
import type { ForfeitVoidActor } from '../matches/forfeit-void';
import { bringBackRecords, takeOutBouts, type TakenOut } from '../matches/out-bouts';
import { forfeitRulesRefusal, teamForfeitRules } from '../penalties/forfeit-rules-in-force';
import { inOutOrder } from '../phases/out-entrants';
import type { SetTeamOutDto } from './dto/teams.dto';
import { runningTeamBouts } from './team-bout-running';
import { refuseBackWhileFull } from './team-cap';
import {
  liveStatusRecords,
  outOpponentTeams,
  outTeamsOf,
  readTeamOut,
  teamOutCause,
  teamSideOf,
  writeTeamOut,
  writeTeamOutAudit,
  type TeamOut,
  type TeamSpell,
} from './team-out';
import {
  backCheckOf,
  outCheckOf,
  type BackCheck,
  type CheckDeps,
  type OutCheck,
} from './team-out-check';
import { teamOutSwitch, teamStatusChanged, teamWithdrawBoutRunning } from './team-refusals';

/** How many times the bouts follow a status that moves while they do, before a 5xx. */
const RECONCILE_ROUNDS = 3;

/**
 * What one follow did: the bouts it forfeited (one per Pool to hand on), the records it voided,
 * and the bouts it put back.
 */
export interface Followed extends TakenOut {
  broughtBack: number;
  putBack: string[];
}

/**
 * A team out of its Tournament (slice 8; rulings 1338, 1339, 1341, 1344, 1346; Calls 84, 86, 87):
 * the organiser's hand, the only cause. Taking a team out forfeits every unfought Pool Match of it
 * at once, scored by its penalty ruleset's forfeit rule for the word's reason (Call 82); a Match in
 * the bracket stays for the organiser (ruling 1340). Bringing it back voids exactly what its
 * status forfeited and puts those Pool Matches back unfought; a bracket already filled stays.
 *
 * Nothing is written before the last refusal. A press cut short after the status write leaves the
 * team out with Matches not forfeited: no retry repairs it (a press for the stored status is
 * refused), Bring back then Take out does (Call 84 step 3); when the Tournament is full, Bring back
 * is refused (ruling 1366): raise its maximum, or take another team out, first. A Take out that
 * lands while a Pool writer runs ("Generate Pools", a seat added, moved or removed: after its read
 * of the teams, before its insert) finds no bout to forfeit; the writer's own follow after its
 * last insert forfeits them (`followOutTeams`, through `BoutWritesService`): that window is closed.
 */
@Injectable()
export class TeamStatusService {
  private readonly logger = new Logger(TeamStatusService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly clock: ClockService,
    private readonly scoring: ScoringService,
    private readonly matchCompletion: MatchCompletionService,
    private readonly frozenResults: FrozenResultsGuard,
    private readonly tournamentCompletion: TournamentCompletionService,
  ) {}

  /** Every refusal of a press (Call 84 steps 1 to 6), before its first write: `setOut` and the checks. */
  private async ready(
    tournamentId: string,
    teamId: string,
    dto: SetTeamOutDto,
    userId: string,
  ): Promise<{ team: TeamOut; rules: ForfeitRulesInForce }> {
    const team = await readTeamOut(this.supabase.service, tournamentId, teamId);
    // On an Event that is over, a super admin's only: the Fighter's hand (context 8).
    await this.frozenResults.assertTournamentResultsOpen(tournamentId, userId);
    // Before any write: rules that do not parse refuse the press, never a team out unforfeited.
    const rules = await this.rulesOf(tournamentId);
    await this.refuseStaleOrBlocked(team, dto);
    return { team, rules };
  }

  /** What `setOut` with this word will do, or the refusal it will answer: nothing is written. */
  async checkOut(
    tournamentId: string,
    teamId: string,
    dto: SetTeamOutDto & { outStatus: TeamOutStatus },
    userId: string,
  ): Promise<OutCheck> {
    const { team } = await this.ready(tournamentId, teamId, dto, userId);
    return outCheckOf(this.checkDeps, team);
  }

  /** What `setOut` to bring the team back will do, or the refusal it will answer (a full Tournament). */
  async checkBack(
    tournamentId: string,
    teamId: string,
    expected: TeamOutStatus,
    userId: string,
  ): Promise<BackCheck> {
    const { team } = await this.ready(tournamentId, teamId, { outStatus: null, expected }, userId);
    return backCheckOf(this.checkDeps, team);
  }

  /** Take the team out, or bring it back (Call 84; its audit line, Call 88, after the write). */
  async setOut(
    tournamentId: string,
    teamId: string,
    dto: SetTeamOutDto,
    userId: string,
  ): Promise<TeamOutAnswer> {
    const db = this.supabase.service;
    const { team, rules } = await this.ready(tournamentId, teamId, dto, userId);
    const written = await writeTeamOut(
      db,
      team,
      dto.outStatus,
      dto.expected,
      new Date().toISOString(),
    );
    if (!written) throw teamStatusChanged();
    // The audit line right after the status write, both ways: who did it is kept even when the
    // follow or the hand-off then fails.
    await writeTeamOutAudit(db, {
      actorUserId: userId,
      tournamentId,
      teamName: team.name,
      from: dto.expected,
      to: dto.outStatus,
    });
    const followed = await this.follow(written, rules, { userId });
    await this.handOn(followed);
    return {
      outStatus: dto.outStatus,
      forfeited: followed.forfeited,
      broughtBack: followed.broughtBack,
    };
  }

  /**
   * After a Pool writer (ruling 1375, through `BoutWritesService`): every team out of the
   * Tournament follows its status again, so a Pool bout written under a team already out is
   * forfeited, and one put back by hand on a Pool remade since is forfeited too (ruling 1378). The
   * race (Race 5): a Take out writes the status, then its follow reads the bouts; a writer inserts
   * its bouts, then this reads the status; whichever runs second sees the other's write. The teams
   * follow in the order they went out (ruling 131). A team whose follow throws is logged and kept,
   * the others still follow, then one hand-off; then it throws, naming the teams that did not
   * follow and a hand-off that failed. Nobody out: one read, and nothing else.
   */
  async followOutTeams(tournamentId: string, actor: ForfeitVoidActor): Promise<void> {
    const out = await outTeamsOf(this.supabase.service, tournamentId);
    if (out.length === 0) return;
    const rules = await this.rulesOf(tournamentId);
    const merged: Followed = {
      forfeited: 0,
      ended: [],
      boutPerUnit: new Map(),
      broughtBack: 0,
      putBack: [],
    };
    const failed: string[] = [];
    for (const team of inOutOrder(out)) {
      try {
        const followed = await this.follow(team, rules, actor);
        this.tookOut(merged, followed);
        merged.broughtBack += followed.broughtBack;
        merged.putBack.push(...followed.putBack);
      } catch (error) {
        this.logger.error(`Team ${team.id} did not follow a Pool write`, (error as Error).stack);
        failed.push(`${team.name}: ${(error as Error).message}`);
      }
    }
    try {
      await this.handOn(merged);
    } catch (error) {
      // Kept beside the teams that did not follow: thrown alone, it would drop their names.
      this.logger.error(`The Pools were not handed on after a Pool write`, (error as Error).stack);
      failed.push(`the hand-off: ${(error as Error).message}`);
    }
    if (failed.length > 0) {
      throw new Error(
        `The out teams of Tournament ${tournamentId} did not all follow: ${failed.join('; ')}`,
      );
    }
  }

  /** Call 84 steps 3 to 6, and Bring back's place under the cap (ruling 1366), before any write. */
  private async refuseStaleOrBlocked(team: TeamOut, dto: SetTeamOutDto): Promise<void> {
    // No retry path: a press for the stored status is a press from a stale list.
    if (team.outStatus === dto.outStatus || team.outStatus !== dto.expected) {
      throw teamStatusChanged();
    }
    // Bring back takes a place again (ruling 1366): after the stale checks, so a stale list is
    // told to read again before it is told the Tournament is full; before any write.
    if (dto.outStatus === null) {
      await refuseBackWhileFull(this.supabase.service, team.tournamentId);
      return;
    }
    // Stored as `expected`, out, and another word asked: the other word.
    if (team.outStatus !== null) throw teamOutSwitch();
    // Ruling 1344 names Withdraw only: a running Match does not refuse the undo.
    if ((await runningTeamBouts(this.supabase.service, [team.id])).length > 0) {
      throw teamWithdrawBoutRunning();
    }
  }

  /**
   * The team's Pool bouts follow its status (Call 87), until a reading of the status after them
   * finds it in or out as it was: a press on the same team landing meanwhile moves it, and the
   * last follow to finish leaves the bouts where the status says (Race 1). A status that keeps
   * moving is a 5xx. A pass that finds the team out forfeits its unfought bouts, but those put
   * back by hand in this spell (`takeOutBouts`); a pass that finds it in voids the records its
   * status wrote and puts their bouts back (`bringBackRecords`, Call 86). Then each bout put back
   * whose other team is out is forfeited by that team, through its own loop and re-read: what its
   * loop puts back is not followed further (the Fighter's shape). The rules are the ones the door
   * read before its write.
   */
  async follow(
    team: TeamSpell,
    rules: ForfeitRulesInForce,
    actor: ForfeitVoidActor,
  ): Promise<Followed> {
    const followed: Followed = {
      forfeited: 0,
      ended: [],
      boutPerUnit: new Map(),
      broughtBack: 0,
      putBack: [],
    };
    await this.followStatus(team, rules, actor, followed);
    const ours = [...followed.putBack];
    for (const opponent of await outOpponentTeams(this.supabase.service, team.id, ours)) {
      await this.followStatus(opponent, rules, actor, followed);
    }
    return followed;
  }

  private async followStatus(
    team: TeamSpell,
    rules: ForfeitRulesInForce,
    actor: ForfeitVoidActor,
    followed: Followed,
  ): Promise<void> {
    const db = this.supabase.service;
    let current = team;
    for (let round = 0; round < RECONCILE_ROUNDS; round++) {
      const status = current.outStatus;
      if (status !== null) {
        const cause = teamOutCause(status);
        const side = teamSideOf(current);
        this.tookOut(
          followed,
          await takeOutBouts(this.boutDeps, side, async () => cause, rules, actor),
        );
      } else {
        const records = await liveStatusRecords(db, current);
        const back = await bringBackRecords(this.boutDeps, records, actor);
        followed.broughtBack += back.voided;
        followed.putBack.push(...back.putBack);
      }
      current = await readTeamOut(db, team.tournamentId, team.id);
      if ((current.outStatus !== null) === (status !== null)) return;
    }
    throw new InternalServerErrorException(
      `The status of team ${team.id} kept moving while its Matches followed it`,
    );
  }

  private tookOut(followed: TakenOut, taken: TakenOut): void {
    followed.forfeited += taken.forfeited;
    followed.ended.push(...taken.ended);
    for (const [unit, bout] of taken.boutPerUnit) {
      if (!followed.boutPerUnit.has(unit)) followed.boutPerUnit.set(unit, bout);
    }
  }

  /**
   * Each bout put back goes to the completion owner (a no-op off Swiss), then each Pool phase the
   * follow completed bouts in, once: the last forfeit closes the Pool and fills the bracket (ruling
   * 109). Safe twice (Race 6). Nothing un-fills a bracket: it stays as filled (Call 86, 1346).
   */
  private async handOn(followed: Followed): Promise<void> {
    for (const matchId of new Set(followed.putBack)) {
      await this.matchCompletion.onBoutPutBack(matchId);
    }
    for (const matchId of followed.boutPerUnit.values()) {
      await this.matchCompletion.onMatchCompleted(matchId);
    }
    this.matchCompletion.pistesMoveOn(followed.ended);
  }

  private get checkDeps(): CheckDeps {
    return { db: this.supabase.service, completion: this.tournamentCompletion };
  }

  private get boutDeps(): BoutDeps {
    return {
      db: this.supabase.service,
      clock: this.clock,
      scoring: this.scoring,
      logger: this.logger,
    };
  }

  /** The penalty ruleset's own forfeit rules (972, call 1); unparsable ones are a 409. */
  private async rulesOf(tournamentId: string): Promise<ForfeitRulesInForce> {
    try {
      return await teamForfeitRules(this.supabase.service, tournamentId);
    } catch (error) {
      throw forfeitRulesRefusal(error);
    }
  }
}
