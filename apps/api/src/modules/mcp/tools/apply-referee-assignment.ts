/**
 * `apply_referee_assignment` — the write half of preview → yes → apply (slice 4a). It takes
 * nothing but the sealed confirmation `preview_referee_assignment` handed out, asks every
 * question of the preview again, writes the one change, and leaves an audit row.
 *
 * The race it handles: someone changes the bout's referee in the app between preview and
 * apply. The holder must still be the one the preview saw (call H), and a warning the person
 * did not see refuses (call I). A replay of the token meets the new holder and refuses.
 *
 * The race it closes: two applies of one Event at once (two Matches that overlap, one referee).
 * Each would judge before the other's write lands, and both would pass. The Match read, the
 * write gate, the recheck and the write run one apply at a time per Event (`runOnePerEvent`, in
 * this process only), so the second judges a crew that holds the first's write, and an Event
 * and an editor bar as they are after its wait.
 *
 * The race it accepts: the write does not compare the holder again. A change made in the app
 * between the crew re-read and the write is overwritten, and the audit row's `previousPersonId`
 * names the holder the re-read saw. The window is the roster read, the checker and the write's
 * own board-lock and checker reads, all database reads of milliseconds: the app name, the one call to
 * the auth server, is read before the re-read so it cannot stretch the window. The write still
 * refuses an Impossible reason born in it; a Discouraged one only when the preview showed none
 * (`confirm` false), as ARCHITECTURE §28.5c's "The races, named" accepts.
 */
import { ConflictException, Logger } from '@nestjs/common';
import type { RefereeReason } from '@myclash/rulesets/scheduling/referee-checker';
import { insertAuditLog } from '../../../common/audit-log';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { appName } from './connector-app-name';
import { isRefusal, type McpRefusal } from './mcp-answer';
import { runOnePerEvent } from './one-write-per-event';
import {
  holderOf,
  impossibleRefusal,
  judgeSwap,
  LOCKED_REFUSAL,
  maintenanceRefusal,
  MATCH_SELECT,
  missingSkillRefusal,
  noPlaceRefusal,
  readCrewRows,
  refereeWriteRefusal,
  rowsAfterWrite,
  toWriteMatch,
  uncheckedFightersNotice,
  type GateEvent,
  type RosterReferee,
  type WriteMatch,
  type WritePerson,
} from './referee-write-gate';
import { eventSkills, type RefereeSkill } from '../../referees/event-skills';
import { openConfirmation, type RefereeConfirmation } from './write-confirmation';

const logger = new Logger('ApplyRefereeAssignment');

export interface ApplyRefereeAnswer {
  result: 'Done';
  match: string;
  role: string;
  from: string | null;
  to: string | null;
  /** The bout's unit holds a team MyClash cannot fully check (ruling 1126); false on a removal. */
  uncheckedFighters: boolean;
  /** The cannot-check sentence when `uncheckedFighters`, else null. It blocked nothing. */
  notice: string | null;
}

const STALE: McpRefusal = {
  refusal: 'This confirmation is not valid any more. Preview the change again.',
};

const changed = (match: WriteMatch): McpRefusal => ({
  refusal: `The referees of ${match.code} changed since the preview. Preview the change again.`,
});

/**
 * The preview's bout select with the Event inside the round code's own `phases` embed: one
 * embed of `phases`, not two. Should `ROUND_CODE_INPUTS` stop naming `tournaments(weapon,name)`, the
 * replace finds nothing, `readMatch` throws "no Event embed" and the select pin goes red.
 */
export const APPLY_MATCH_SELECT = MATCH_SELECT.replace(
  'tournaments(weapon,name)',
  'tournaments(weapon,name,events(id,name,status))',
);

/** The bout and its Event, from the Match row (never from the token); null when it is gone. */
async function readMatch(
  deps: McpToolDeps,
  matchId: string,
): Promise<{ event: GateEvent; match: WriteMatch } | null> {
  const { data, error } = await deps.supabase.service
    .from('matches')
    .select(APPLY_MATCH_SELECT)
    .eq('id', matchId)
    .maybeSingle();
  if (error) throw new Error(`match read failed: ${error.message}`);
  if (!data) return null;
  const row = data as unknown as Record<string, unknown>;
  const phase = row['phases'] as { tournaments?: { events?: GateEvent | null } | null } | null;
  const event = phase?.tournaments?.events;
  if (!event) throw new Error('match read failed: no Event embed');
  return { event, match: toWriteMatch(row) };
}

/** The new referee as the roster lists them now; null when they left the roster. */
async function rosterPerson(
  deps: McpToolDeps,
  eventId: string,
  caller: McpCaller,
  personId: string,
): Promise<RosterReferee | null> {
  const roster = await deps.qualifications.listEventReferees(eventId, caller.userId);
  return roster.find((r) => r.personId === personId) ?? null;
}

type Checked = {
  from: string | null;
  to: string | null;
  person: WritePerson | null;
  /** The recheck's verdict says a team of the bout's unit cannot be fully checked. */
  uncheckedFighters: boolean;
};

/**
 * The preview's questions again, on the crew as it is now: the holder is still `prev` (call H);
 * a removal still takes off a Match row (call M); a swap's referee still holds the role's
 * skill, the swap is judged again, and a warning the person did not see refuses (call I); who
 * holds the role once written is still `next` (call H). Answers who held the role, who will,
 * and the new one.
 */
async function recheck(
  deps: McpToolDeps,
  caller: McpCaller,
  token: RefereeConfirmation,
  event: GateEvent,
  found: { match: WriteMatch; skill: RefereeSkill },
): Promise<Checked | McpRefusal> {
  const { match, skill } = found;
  const rows = await readCrewRows(deps, event.id, match.seat);
  const holder = holderOf(rows, match.seat, skill.id);
  if ((holder?.personId ?? null) !== token.prev) return changed(match);
  let person: WritePerson | null = null;
  let uncheckedFighters = false;
  if (token.personId === null) {
    if (holder?.scopeType !== 'match') return changed(match);
  } else {
    const listed = await rosterPerson(deps, event.id, caller, token.personId);
    if (!listed) return changed(match);
    // Before the checker, whose skill check would throw a 400: the generic failure.
    const unskilled = missingSkillRefusal(listed, skill, event);
    if (unskilled) return unskilled;
    person = listed;
    const verdict = await judgeSwap(deps, event.id, match, skill, person);
    if (isRefusal(verdict)) return verdict;
    const unseen = verdict.warnings.filter((w) => !token.codes.includes(w.code));
    if (unseen.length > 0) {
      const words = unseen.map((w) => w.text).join(' ');
      return { refusal: `Something changed since the preview: ${words} Preview the change again.` };
    }
    // The notice blocks nothing (ADR-016): one born since the preview is said, never refused.
    uncheckedFighters = verdict.uncheckedFighters;
  }
  const after = rowsAfterWrite(rows, match.seat, skill.id, person);
  // Who takes the role is what the person agreed to: after a removal, the Lice's holder must
  // still be the one the preview named (for a swap it is the new person).
  const next = holderOf(after, match.seat, skill.id);
  if ((next?.personId ?? null) !== token.next) return changed(match);
  return { from: holder?.name ?? null, to: next?.name ?? null, person, uncheckedFighters };
}

/**
 * The write. It asks the lock and judges again inside; each 409 it refuses with is a refusal
 * here. `referee_needs_confirmation` is a warning born between the recheck and the write.
 */
async function write(
  deps: McpToolDeps,
  token: RefereeConfirmation,
  found: { match: WriteMatch; skill: RefereeSkill },
  person: WritePerson | null,
): Promise<McpRefusal | null> {
  try {
    const confirm = token.codes.length > 0;
    await deps.matches.setRefereeRoleAssignment(token.matchId, token.role, token.personId, confirm);
    return null;
  } catch (refused) {
    if (!(refused instanceof ConflictException)) throw refused;
    const body = refused.getResponse() as { code?: unknown; reasons?: RefereeReason[] };
    if (body.code === 'referee_board_locked') return LOCKED_REFUSAL;
    if (body.code === 'referee_needs_confirmation') return changed(found.match);
    // A place taken out in Staffing between the recheck and the write.
    if (body.code === 'referee_no_place') return noPlaceRefusal(found.skill, found.match);
    if (body.code === 'referee_impossible' && person) {
      return impossibleRefusal(person, found.skill, found.match, body.reasons ?? []);
    }
    throw refused;
  }
}

/**
 * Inside the per-Event lock: the Match and its Event read again, the write gate again, the
 * recheck and the write. A wait behind another apply can outlast the caller's editor rights,
 * the Event's status, the board's lock or maintenance, so the gate judges the Event as it is
 * after the wait. Database reads only: no call to the auth server.
 */
async function gateRecheckWrite(
  deps: McpToolDeps,
  caller: McpCaller,
  token: RefereeConfirmation,
  skill: RefereeSkill,
): Promise<{ match: WriteMatch; checked: Checked } | McpRefusal> {
  const read = await readMatch(deps, token.matchId);
  if (!read) return STALE;
  const { event, match } = read;
  const gate = await refereeWriteRefusal(event, caller, deps);
  if (gate) return gate;
  const checked = await recheck(deps, caller, token, event, { match, skill });
  if (isRefusal(checked)) return checked;
  return (await write(deps, token, { match, skill }, checked.person)) ?? { match, checked };
}

export async function applyRefereeAssignment(
  confirmation: string,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<ApplyRefereeAnswer | McpRefusal> {
  // Maintenance first: before the token is opened or anything is read.
  const maintenance = await maintenanceRefusal(deps);
  if (maintenance) return maintenance;
  if (!deps.confirmKey) throw new Error('no confirmation key: SUPABASE_JWT_SECRET is unset');
  const token = openConfirmation(deps.confirmKey, confirmation, caller, Date.now(), 'referee');
  if (!token) return STALE;
  const read = await readMatch(deps, token.matchId);
  if (!read) return STALE;
  const { event } = read;
  // An early exit: a caller the gate refuses makes no call to the auth server. The gate is
  // asked again inside the lock, where it counts.
  const early = await refereeWriteRefusal(event, caller, deps);
  if (early) return early;
  // Before the lock: this call goes to the auth server, with no timeout of ours. Inside the
  // lock there is no call to the auth server, only database reads, so no apply of the Event
  // waits on the auth server.
  const clientName = await appName(deps, caller.clientId);
  const skill = (await eventSkills(deps.supabase.service, event.id)).find(
    (s) => s.id === token.role,
  );
  if (!skill) return STALE;
  // One gate, recheck and write at a time per Event: a second apply judges after the first wrote.
  const done = await runOnePerEvent(event.id, () => gateRecheckWrite(deps, caller, token, skill));
  if (isRefusal(done)) return done;
  await audit(deps, caller, token, { clientName, roleName: skill.name });
  const { from, to, person, uncheckedFighters } = done.checked;
  return {
    result: 'Done',
    match: done.match.code,
    role: skill.name,
    from,
    to,
    uncheckedFighters,
    notice: person && uncheckedFighters ? uncheckedFightersNotice(done.match, person) : null,
  };
}

/**
 * The audit row, after the write only. A failed insert is logged, never the write's failure.
 * `roleName` beside `role`: the skill id is a technical string (`arbitre_declarant`, `custom-…`).
 */
async function audit(
  deps: McpToolDeps,
  caller: McpCaller,
  token: RefereeConfirmation,
  names: { clientName: string | null; roleName: string },
): Promise<void> {
  const action =
    token.personId === null ? 'match.referee_role_removed' : 'match.referee_role_assigned';
  const { error } = await insertAuditLog(deps.supabase.service, {
    actorUserId: caller.userId,
    action,
    entityType: 'match',
    entityId: token.matchId,
    payload: {
      via: 'mcp',
      clientId: caller.clientId,
      clientName: names.clientName,
      role: token.role,
      roleName: names.roleName,
      previousPersonId: token.prev,
      personId: token.personId,
      confirmedReasons: token.codes,
    },
  });
  if (error) logger.error(`Could not write audit log for ${action} on match:${token.matchId}`);
}
