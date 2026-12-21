/**
 * `preview_referee_assignment` — the read-only half of preview → yes → apply (slice 4a). It
 * says what assigning, swapping or removing one referee on one Match would do, and hands back
 * a sealed confirmation that `apply_referee_assignment` needs. It writes nothing.
 */
import { winningAssignmentRows } from '../../matches/resolve-match-referees';
import { namedBest } from '../../tournament-query/tournament-query.names';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { fold } from '../../../common/fold';
import { matchByCode, tournamentBouts } from './match-by-code';
import { isRefusal, type McpRefusal } from './mcp-answer';
import { readableTournamentId, type McpEvent } from './readable-event';
import {
  holderOf,
  judgeSwap,
  missingSkillRefusal,
  readCrewRows,
  refereeWriteRefusal,
  rowsAfterWrite,
  uncheckedFightersNotice,
  type CrewRow,
  type WriteMatch,
} from './referee-write-gate';
import { eventSkills, type RefereeSkill } from '../../referees/event-skills';
import { sealConfirmation } from './write-confirmation';

export interface PreviewRefereeArgs {
  event: string;
  tournament: string;
  /** The bout's round code, as the app shows it (`LSW-P2-M04`). */
  match: string;
  /** The role's name or id. */
  role: string;
  /** The referee's full name; null removes the holder. */
  referee: string | null;
}

export interface PreviewRefereeAnswer {
  match: {
    code: string;
    tournament: string;
    start: string | null;
    timezone: string;
    piste: string | null;
    red: string | null;
    blue: string | null;
  };
  role: string;
  from: string | null;
  to: string | null;
  crewBefore: { role: string; name: string }[];
  crewAfter: { role: string; name: string }[];
  level: 'fine' | 'discouraged';
  warnings: string[];
  /** The bout's unit holds a team MyClash cannot fully check (ruling 1126); false on a removal. */
  uncheckedFighters: boolean;
  /** The cannot-check sentence when `uncheckedFighters`, else null. It blocks nothing. */
  notice: string | null;
  confirmation: string;
  expiresAt: string;
  next: string;
}

const NEXT =
  'Show the person this change, the crew after it, every warning and the notice when there ' +
  'is one; call apply_referee_assignment only after they say yes.';

/** The role by its name or id (call P), case- and accent-blind. */
function findSkill(
  skills: readonly RefereeSkill[],
  text: string,
  event: McpEvent,
): RefereeSkill | McpRefusal {
  const wanted = fold(text.trim());
  const found = skills.filter((s) => fold(s.id) === wanted || fold(s.name) === wanted);
  if (found.length === 1) return found[0]!;
  const names = skills.map((s) => s.name).join(', ');
  if (found.length === 0) {
    return { refusal: `No referee role "${text}" at ${event.name}; its roles are: ${names}.` };
  }
  return {
    refusal: `Several referee roles at ${event.name} are "${text}"; its roles are: ${names}.`,
  };
}

interface RosterPerson {
  personId: string;
  displayName: string;
  clubLabel: string | null;
}

/**
 * The referee by full name (call Q), from the Event's referee roster, one row per person: the
 * panel's matcher (an exact name wins over a "contains"), with the accents folded first.
 */
async function findReferee(
  deps: McpToolDeps,
  event: McpEvent,
  caller: McpCaller,
  text: string,
  skill: RefereeSkill,
): Promise<RosterPerson | McpRefusal> {
  const roster = await deps.qualifications.listEventReferees(event.id, caller.userId);
  const named = namedBest(roster, (r) => fold(r.displayName), fold(text));
  if (named.length === 0) {
    return { refusal: `No referee "${text}" on the referee roster of ${event.name}.` };
  }
  if (named.length > 1) {
    const who = named.map((r) => `${r.displayName} (${r.clubLabel ?? 'no club'})`).join(', ');
    return { refusal: `Several referees of ${event.name} match "${text}": ${who}. Which one?` };
  }
  const person = named[0]!;
  return missingSkillRefusal(person, skill, event) ?? person;
}

/**
 * A removal takes off only a holder of THIS Match (call M). The person named one Match: somebody who
 * holds the role for a whole Pool is taken off on the Pools page, where the whole Pool shows.
 */
function removalRefusal(holder: CrewRow | null, skill: RefereeSkill, match: WriteMatch) {
  if (!holder) return { refusal: `Nobody holds ${skill.name} on this Match.` };
  if (holder.scopeType === 'pool') {
    return {
      refusal:
        `${holder.name} holds ${skill.name} for all of Pool ${match.poolNumber}, not this Match ` +
        'alone. Change it on the Pools page, or name someone for this Match.',
    };
  }
  if (holder.scopeType !== 'match') {
    return {
      refusal:
        `${holder.name} holds ${skill.name} for every Match on ${match.piste ?? 'its piste'}, not this Match ` +
        'alone. Change it in MyClash, or name someone for this Match.',
    };
  }
  return null;
}

type Judged = {
  level: 'fine' | 'discouraged';
  warnings: string[];
  codes: string[];
  uncheckedFighters: boolean;
};

/** The checker's verdict on the swap (Impossible refuses), with the codes the token seals. */
async function judge(
  deps: McpToolDeps,
  eventId: string,
  match: WriteMatch,
  skill: RefereeSkill,
  person: RosterPerson,
): Promise<Judged | McpRefusal> {
  const verdict = await judgeSwap(deps, eventId, match, skill, person);
  if (isRefusal(verdict)) return verdict;
  return {
    level: verdict.level,
    warnings: verdict.warnings.map((w) => w.text),
    codes: [...new Set(verdict.warnings.map((w) => w.code))].sort(),
    uncheckedFighters: verdict.uncheckedFighters,
  };
}

/**
 * The crew before and after (call M2): the write changes who holds the role on this Match
 * (`rowsAfterWrite`), and every other role keeps who holds it.
 */
function crews(
  rows: CrewRow[],
  match: WriteMatch,
  skill: RefereeSkill,
  person: RosterPerson | null,
  skills: readonly RefereeSkill[],
) {
  const { seat } = match;
  const roleName = (role: string | null) => skills.find((s) => s.id === role)?.name ?? role ?? '';
  const crewOf = (all: CrewRow[]) =>
    winningAssignmentRows(all, seat).map((r) => ({ role: roleName(r.role), name: r.name }));
  const after = rowsAfterWrite(rows, seat, skill.id, person);
  // `next` holds the role once written: after a removal, a Lice's holder of the same role takes the
  // Match back, so "nobody" is said only when nobody holds it.
  const next = holderOf(after, seat, skill.id);
  return { next, crewBefore: crewOf(rows), crewAfter: crewOf(after) };
}

/** The bout's two fighters, by the view the schedule grid reads. A failed read throws. */
async function fighters(deps: McpToolDeps, matchId: string) {
  const { data, error } = await deps.supabase.service
    .from('vw_tournament_query_matches')
    .select('red_name, blue_name')
    .eq('match_id', matchId)
    .maybeSingle();
  if (error) throw new Error(`fighter names read failed: ${error.message}`);
  const row = data as { red_name: string | null; blue_name: string | null } | null;
  return { red: row?.red_name?.trim() || null, blue: row?.blue_name?.trim() || null };
}

export async function previewRefereeAssignment(
  args: PreviewRefereeArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<PreviewRefereeAnswer | McpRefusal> {
  // No key, no token: never answer a preview that apply could not check.
  if (!deps.confirmKey) throw new Error('no confirmation key: SUPABASE_JWT_SECRET is unset');
  const readable = await readableTournamentId(args.event, args.tournament, caller, deps);
  if (isRefusal(readable)) return readable;
  const { event, tournamentId } = readable;
  const gate = await refereeWriteRefusal(event, caller, deps);
  if (gate) return gate;
  const bouts = await tournamentBouts(deps, tournamentId);
  const match = matchByCode(bouts, args.match);
  if (isRefusal(match)) return match;
  const skills = await eventSkills(deps.supabase.service, event.id);
  const skill = findSkill(skills, args.role, event);
  if (isRefusal(skill)) return skill;
  const person =
    args.referee === null ? null : await findReferee(deps, event, caller, args.referee, skill);
  if (person && isRefusal(person)) return person;

  const rows = await readCrewRows(deps, event.id, match.seat);
  const holder = holderOf(rows, match.seat, skill.id);
  const judged = await decide(deps, event.id, match, skill, person, holder);
  if (isRefusal(judged)) return judged;
  return answerOf(
    { event, tournament: bouts.tournament, match, skill, person, holder, rows, skills, judged },
    caller,
    deps,
    deps.confirmKey,
  );
}

/**
 * A swap: the same person refuses, else the checker judges. A removal: no judging (taking
 * someone off a slot breaks no referee rule, `matches.service.ts` skips it too), call M only.
 */
async function decide(
  deps: McpToolDeps,
  eventId: string,
  match: WriteMatch,
  skill: RefereeSkill,
  person: RosterPerson | null,
  holder: CrewRow | null,
): Promise<Judged | McpRefusal> {
  if (!person) {
    const removal = { level: 'fine' as const, warnings: [], codes: [], uncheckedFighters: false };
    return removalRefusal(holder, skill, match) ?? removal;
  }
  if (holder?.personId === person.personId) {
    return { refusal: `${person.displayName} already holds ${skill.name} on ${match.code}.` };
  }
  return judge(deps, eventId, match, skill, person);
}

interface Preview {
  event: McpEvent;
  tournament: string;
  match: WriteMatch;
  skill: RefereeSkill;
  person: RosterPerson | null;
  holder: CrewRow | null;
  rows: CrewRow[];
  skills: readonly RefereeSkill[];
  judged: Judged;
}

/**
 * The answer, with the sealed confirmation: who, the role, the holder at preview, who holds the
 * role once written (`to`), the codes.
 */
async function answerOf(
  p: Preview,
  caller: McpCaller,
  deps: McpToolDeps,
  key: Buffer,
): Promise<PreviewRefereeAnswer> {
  const { match, skill, person, holder, judged } = p;
  const { next, crewBefore, crewAfter } = crews(p.rows, match, skill, person, p.skills);
  const { token, expiresAt } = sealConfirmation(
    key,
    {
      kind: 'referee',
      sub: caller.userId,
      cid: caller.clientId,
      matchId: match.seat.matchId,
      role: skill.id,
      personId: person?.personId ?? null,
      prev: holder?.personId ?? null,
      next: next?.personId ?? null,
      codes: judged.codes,
    },
    Date.now(),
  );
  return {
    match: {
      code: match.code,
      tournament: p.tournament,
      start: match.start,
      timezone: p.event.timezone,
      piste: match.piste,
      ...(await fighters(deps, match.seat.matchId)),
    },
    role: skill.name,
    from: holder?.name ?? null,
    to: next?.name ?? null,
    crewBefore,
    crewAfter,
    level: judged.level,
    warnings: judged.warnings,
    uncheckedFighters: judged.uncheckedFighters,
    notice: person && judged.uncheckedFighters ? uncheckedFightersNotice(match, person) : null,
    confirmation: token,
    expiresAt,
    next: NEXT,
  };
}
