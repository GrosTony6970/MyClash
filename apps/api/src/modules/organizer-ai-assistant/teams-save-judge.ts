/**
 * teams-save-judge.ts — what the owner of the teams says of a planned list (slice S9; rulings 1077, 1080.6):
 * a Match that runs, the size lock, and the team rules. A rule that a team breaks and nobody accepts refuses
 * the draft, and says who breaks it; the women rule names nobody.
 */
import type { HttpException } from '@nestjs/common';
import {
  shownFindingOf,
  type ShownFinding,
  type TeamRuleFinding,
  type TeamRuleKind,
} from '@myclash/types/team-rules';
import type { SupabaseClient } from '@supabase/supabase-js';
import { shownName } from '../persons/person-by-name';
import { runningTeamBouts } from '../teams/team-bout-running';
import type { BrokenTeam } from '../teams/team-rosters.refusals';
import type { TeamToSave, TeamsCheck } from '../teams/team-rosters.types';
import { isTeamSizeLocked } from '../teams/team-size-lock';
import { ownerRefusal } from './pool-round-action';
import type { RowOwners } from './row-actions';
import { reservesOf, ruleOf, seatsOf } from './teams-save-build';
import { ruleWords } from './teams-save-draft';
import type { TeamsGround } from './teams-save-ground';
import type { TeamPlan } from './teams-save-plan';
import { ownerWords, TEAM_FAULTS as SAY } from './teams-save-words';

/** Who asks, and the owners they ask. */
export interface TeamsAsk {
  db: SupabaseClient;
  owners: Pick<RowOwners, 'teams' | 'teamRosters'>;
  actorUserId: string;
}

/** A plan as the owner of the save takes it, with what is accepted of it. */
function toSave(plan: TeamPlan, accept: readonly ShownFinding[]): TeamToSave {
  const { ask, stored, name, size, captain, savesRoster } = plan;
  const roster = { seats: seatsOf(plan), reserves: reservesOf(plan), captainPersonId: captain };
  const parts = {
    ...(ask.color !== undefined && { color: ask.color }),
    ...(ask.seed !== undefined && { seed: ask.seed }),
    ...(accept.length > 0 && { accept: [...accept] }),
  };
  if (!stored) return { teamId: null, name, size, ...(savesRoster && { roster }), ...parts };
  return {
    teamId: stored.id,
    ...(name !== stored.name && { name }),
    ...(savesRoster && { roster: { ...roster, size } }),
    expected: { size: stored.size, members: stored.members },
    ...parts,
  };
}

/** What stops a change of the people or the size of a stored team now, team by team. */
export async function standingFaults(
  db: SupabaseClient,
  plans: readonly TeamPlan[],
): Promise<string[]> {
  const saved = plans.flatMap(({ stored, savesRoster, size }) =>
    stored && savesRoster
      ? [{ ...stored, called: shownName(stored.name) ?? 'a team', size, had: stored.size }]
      : [],
  );
  const bouts = await runningTeamBouts(
    db,
    saved.map(({ id }) => id),
  );
  const faults: string[] = [];
  for (const { id, called, size, had } of saved) {
    if (bouts.some((bout) => bout.red_team_id === id || bout.blue_team_id === id)) {
      faults.push(SAY.running(called));
    }
    if (size !== had && (await isTeamSizeLocked(db, id))) faults.push(SAY.sizeLocked(called));
  }
  return faults;
}

/** The rules the teams break and nobody accepts: which, by whom, and what the organiser is asked. */
function brokenWords(ground: TeamsGround, broken: readonly BrokenTeam[]): string {
  const teams = broken.map(({ team, findings }) => {
    const words = findings.map((found) => {
      const line = ruleWords(ruleOf(ground, found, false));
      return found.acceptable
        ? `${line} (\`${found.kind}\`: the person may accept it)`
        : `${line} (nobody can accept this before its first Match: change the size)`;
    });
    return `${shownName(team) ?? 'A team'} breaks a team rule: ${words.join(' ')}`;
  });
  return (
    `${teams.join(' ')} Nothing is drafted. Tell the person which rule it is, and ask whether they accept ` +
    'the team as it is. Only after a clear yes, call again with that rule in `accept` of that team.'
  );
}

type Judged = { check: TeamsCheck; accepts: ShownFinding[][] };

/**
 * The owner's judgement of the list with what is asked to be accepted. A kind is asked; the finding of that
 * kind is what is sent, once the judge has said it: a rule broken comes with the owner's refusal, data that
 * misses with its answer. Each turn finds one more finding to accept, or ends.
 */
export async function judged(
  { owners, actorUserId }: TeamsAsk,
  ground: TeamsGround,
  plans: readonly TeamPlan[],
): Promise<Judged | { refusal: string }> {
  // A team whose people do not change is judged as it stands.
  const accepts = plans.map(({ ask, stored, savesRoster }) =>
    savesRoster ? [] : takenOf(ask.accept, stored?.composition?.findings ?? [], []),
  );
  for (;;) {
    let findings: readonly (readonly TeamRuleFinding[])[];
    let check: TeamsCheck | null = null;
    let broken: BrokenTeam[] = [];
    try {
      const list = plans.map((plan, at) => toSave(plan, accepts[at]!));
      check = await owners.teamRosters.check(ground.tournament.id, list, actorUserId);
      findings = check.teams.map(({ composition }) => composition?.findings ?? []);
    } catch (error) {
      const refusal = ownerRefusal(error);
      if (!refusal) throw error;
      const body = (error as HttpException).getResponse() as {
        teams?: BrokenTeam[];
        params?: Record<string, unknown>;
      };
      if (refusal.code !== 'team_composition' || !body.teams) {
        return { refusal: `${ownerWords(refusal.code, body.params ?? {})} Ask again.` };
      }
      broken = body.teams;
      findings = plans.map((_, at) => broken.find((one) => one.at === at)?.findings ?? []);
    }
    const more = plans.map(({ ask }, at) => takenOf(ask.accept, findings[at]!, accepts[at]!));
    const wanting = broken.filter(({ at, findings: own }) =>
      own.some(({ kind }) => ![...accepts[at]!, ...more[at]!].some((one) => one.kind === kind)),
    );
    if (wanting.length > 0) return { refusal: brokenWords(ground, wanting) };
    if (more.every((own) => own.length === 0)) {
      if (check) return { check, accepts };
      return { refusal: brokenWords(ground, broken) };
    }
    more.forEach((own, at) => accepts[at]!.push(...own));
  }
}

/** The findings of the kinds asked that can be accepted now, and are not among `had`. */
const takenOf = (
  kinds: readonly TeamRuleKind[],
  findings: readonly TeamRuleFinding[],
  had: readonly ShownFinding[],
): ShownFinding[] =>
  findings
    .filter(({ kind, acceptable, accepted }) => kinds.includes(kind) && acceptable && !accepted)
    .filter(({ kind }) => !had.some((one) => one.kind === kind))
    .map(shownFindingOf);

/** What is asked to be accepted and the team does not break or miss: the yes would accept nothing. */
export function acceptFaults(plans: readonly TeamPlan[], { check, accepts }: Judged): string[] {
  if (check.rulesUnreadable && plans.some(({ ask }) => ask.accept.length > 0)) {
    return [SAY.acceptUnreadable()];
  }
  return plans.flatMap(({ ask, stored, name }, at) => {
    const idle = ask.accept.filter((kind) => !accepts[at]!.some((one) => one.kind === kind));
    const team = shownName(stored?.name ?? name) ?? 'this team';
    return idle.length > 0 ? [SAY.acceptNothing(team, idle.join(', '))] : [];
  });
}
