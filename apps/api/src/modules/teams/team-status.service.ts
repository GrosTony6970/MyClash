import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import type { ForfeitRulesInForce } from '@myclash/types/forfeit-rules';
import type { TeamOutAnswer } from '@myclash/types/team-out';
// Value imports ON PURPOSE: `import type` erases the DI metadata of a required parameter.
import { ClockService } from '../matches/clock.service';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { ScoringService } from '../matches/scoring.service';
import { MatchCompletionService } from '../phases/match-completion.service';
import { SupabaseService } from '../supabase/supabase.service';
import type { BoutDeps } from '../matches/fighter-bouts';
import type { ForfeitVoidActor } from '../matches/forfeit-void';
import { takeOutBouts, type TakenOut } from '../matches/out-bouts';
import { forfeitRulesRefusal, teamForfeitRules } from '../penalties/forfeit-rules-in-force';
import type { SetTeamOutDto } from './dto/teams.dto';
import { runningTeamBouts } from './team-bout-running';
import {
  readTeamOut,
  teamOutCause,
  teamSideOf,
  writeTeamOut,
  writeTeamOutAudit,
  type TeamOut,
} from './team-out';
import { teamOutSwitch, teamStatusChanged, teamWithdrawBoutRunning } from './team-refusals';

/** How many times the bouts follow a status that moves while they do, before a 5xx. */
const RECONCILE_ROUNDS = 3;

/**
 * A team out of its Tournament (slice 8; rulings 1338, 1339, 1341, 1344; Calls 84, 87): the
 * organiser's hand, the only cause. Taking a team out forfeits every unfought Pool Match of it at
 * once, scored by its penalty ruleset's forfeit rule for the word's reason (Call 82); a Match in
 * the bracket stays for the organiser (ruling 1340).
 *
 * Nothing is written before the last refusal. A press cut short after the status write leaves the
 * team out with Matches not forfeited: no retry repairs it (a press for the stored status is
 * refused), Bring back then Take out does (Call 84 step 3).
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
  ) {}

  /** Take the team out (Call 84, steps 1 to 9, in that order). */
  async setOut(
    tournamentId: string,
    teamId: string,
    dto: SetTeamOutDto,
    userId: string,
  ): Promise<TeamOutAnswer> {
    const db = this.supabase.service;
    const team = await readTeamOut(db, tournamentId, teamId);
    // On an Event that is over, a super admin's only: the Fighter's hand (context 8).
    await this.frozenResults.assertTournamentResultsOpen(tournamentId, userId);
    // Before any write: rules that do not parse refuse the press, never a team out unforfeited.
    const rules = await this.rulesOf(tournamentId);
    // No retry path: a press for the stored status is a press from a stale list.
    if (team.outStatus === dto.outStatus || team.outStatus !== dto.expected) {
      throw teamStatusChanged();
    }
    // Stored as `expected` and not the word asked: the other word.
    if (team.outStatus !== null) throw teamOutSwitch();
    if ((await runningTeamBouts(db, [team.id])).length > 0) throw teamWithdrawBoutRunning();
    const written = await writeTeamOut(
      db,
      team,
      dto.outStatus,
      dto.expected,
      new Date().toISOString(),
    );
    if (!written) throw teamStatusChanged();
    const taken = await this.follow(written, rules, { userId });
    await this.handOn(taken);
    await writeTeamOutAudit(db, {
      actorUserId: userId,
      tournamentId,
      teamName: team.name,
      from: dto.expected,
      to: dto.outStatus,
    });
    // A take-out gives nothing back.
    return { outStatus: dto.outStatus, forfeited: taken.forfeited, broughtBack: 0 };
  }

  /**
   * The team's Pool bouts follow its status (Call 87), until a reading of the status after them
   * finds it in or out as it was: a press on the same team landing meanwhile moves it, and the
   * last follow to finish leaves the bouts where the status says (Race 1). A status that keeps
   * moving is a 5xx. A pass that finds the team out forfeits its unfought bouts, but those put
   * back by hand in this spell (`takeOutBouts`); a pass that finds it in forfeits nothing. The
   * rules are the ones the door read before its write.
   */
  async follow(
    team: TeamOut,
    rules: ForfeitRulesInForce,
    actor: ForfeitVoidActor,
  ): Promise<TakenOut> {
    const followed: TakenOut = { forfeited: 0, boutPerUnit: new Map() };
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
      }
      current = await readTeamOut(this.supabase.service, team.tournamentId, team.id);
      if ((current.outStatus !== null) === (status !== null)) return followed;
    }
    throw new InternalServerErrorException(
      `The status of team ${team.id} kept moving while its Matches followed it`,
    );
  }

  private tookOut(followed: TakenOut, taken: TakenOut): void {
    followed.forfeited += taken.forfeited;
    for (const [unit, bout] of taken.boutPerUnit) {
      if (!followed.boutPerUnit.has(unit)) followed.boutPerUnit.set(unit, bout);
    }
  }

  /**
   * Each Pool phase the follow completed bouts in goes to the completion owner once: the last
   * forfeit closes the Pool and fills the bracket (ruling 109). Safe twice (Race 6).
   */
  private async handOn(taken: TakenOut): Promise<void> {
    for (const matchId of taken.boutPerUnit.values()) {
      await this.matchCompletion.onMatchCompleted(matchId);
    }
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
