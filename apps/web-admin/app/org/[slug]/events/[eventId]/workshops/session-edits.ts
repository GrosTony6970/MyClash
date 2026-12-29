/**
 * The sessions of the Workshop form (slice 2.1, operator rulings 515, 524, 525). A Workshop may
 * run several sessions: the form holds one line per session (day, start, end, venue), and a save
 * turns the lines into calls. Pure, so what a save sends is tested without the page.
 */
import { isCancelledSession } from '@myclash/schedule-core';
import { minutesIntoDayInZone, zonedDay } from '@myclash/time';
import {
  formatHhmm,
  sessionWrite,
  workshopSessionTimes,
  type PlacedSession,
  type SessionWrite,
} from './workshop-session-times';

/** One session in the form. `id` is null until the session exists. */
export interface SessionLine {
  id: string | null;
  day: string;
  start: string;
  end: string;
  /** The session's venue; '' for none. A new line takes the Workshop's venue (ruling 525). */
  venueId: string;
  /** A cancelled session: locked, struck through; only its ✕ acts, and deletes it (ruling 527). */
  cancelled?: boolean;
  /** A colleague deleted the session, and the organiser had changed this line: no save takes it. */
  gone?: boolean;
  /** A colleague cancelled the session, and what the organiser had typed on this line is dropped. */
  changeLost?: boolean;
}

export interface ExistingSession extends PlacedSession {
  id: string;
  status?: string | null;
}

export type SessionCall =
  | { method: 'PATCH'; line: number; sessionId: string; body: SessionWrite }
  | { method: 'POST'; line: number; body: SessionWrite }
  | { method: 'DELETE'; sessionId: string };

/** "HH:MM" in the Event's zone, the form's own spelling whatever the reader's language. */
const hhmm = (iso: string, tz: string) => {
  const minutes = minutesIntoDayInZone(iso, tz);
  return minutes === null ? '' : (formatHhmm(minutes) ?? '');
};

/** The form's lines for the sessions a Workshop has; one blank line when it has none. */
export function linesOf(
  sessions: readonly ExistingSession[],
  tz: string,
  workshopVenueId: string,
): SessionLine[] {
  if (sessions.length === 0) return [blankLine(workshopVenueId)];
  return sessions.map((s) => ({
    id: s.id,
    day: s.startsAt ? (zonedDay(s.startsAt, tz) ?? '') : '',
    start: s.startsAt ? hhmm(s.startsAt, tz) : '',
    end: s.endsAt ? hhmm(s.endsAt, tz) : '',
    venueId: s.venueId ?? '',
    ...(isCancelledSession(s) ? { cancelled: true } : {}),
  }));
}

export const blankLine = (venueId: string): SessionLine => ({
  id: null,
  day: '',
  start: '',
  end: '',
  venueId,
});

const sameLine = (a: SessionLine, b: SessionLine | undefined) =>
  b !== undefined &&
  a.day === b.day &&
  a.start === b.start &&
  a.end === b.end &&
  a.venueId === b.venueId &&
  Boolean(a.cancelled) === Boolean(b.cancelled);

/** What a line with no end or no venue of its own takes from its Workshop. */
export interface WorkshopOfLines {
  tz: string;
  durationMinutes: number | null;
  venueId: string;
}

/** The listed session is the one a save of this line, which has no id, makes. */
function madeFrom(line: SessionLine, listed: SessionLine, workshop: WorkshopOfLines): boolean {
  const { tz, durationMinutes, venueId } = workshop;
  const sent = line.id === null ? timesOf(line, tz, durationMinutes) : null;
  const stored = timesOf(listed, tz, durationMinutes);
  return (
    !listed.cancelled &&
    sent !== null &&
    sent.startTime === stored?.startTime &&
    sent.endTime === stored.endTime &&
    (line.venueId || venueId) === listed.venueId
  );
}

/**
 * The open form after its Workshop was read again. A session a colleague added gets a line: with
 * none, the next save would read it as removed, and delete it. One they changed takes its new
 * values, or the next save would send the old ones back; but a line the organiser changed since it
 * was shown keeps what they typed, and is sent. One they deleted leaves the form; its line stays,
 * `gone`, when the organiser had changed it. One they cancelled is locked, whatever was typed: the
 * server moves no cancelled session (ruling 527). A new one made from a line with no id takes that
 * line: the answer to its creation was lost, and the next save would make it twice.
 *
 * `shown`: the line of each session as last taken from the list, and of each one this form made.
 * `wasListed`: the sessions of the list taken before this one: a session this form made is in neither until a later
 * read, and is not deleted for that.
 */
export function takeList(
  form: { sessions: SessionLine[]; shown: SessionLine[] },
  wasListed: readonly string[],
  listed: readonly SessionLine[],
  workshop: WorkshopOfLines,
): { sessions: SessionLine[]; shown: SessionLine[] } {
  const before = new Map(form.shown.map((l) => [l.id, l]));
  const news = listed.filter((l) => l.id !== null && !sameLine(l, before.get(l.id)));
  const newOf = new Map(news.map((l) => [l.id, l]));
  const added = news.filter((l) => !before.has(l.id));
  const deleted = wasListed.filter((id) => !listed.some((l) => l.id === id));
  const kept = form.sessions.flatMap((line) => {
    const untouched = sameLine(line, before.get(line.id));
    if (line.id && deleted.includes(line.id)) return untouched ? [] : [{ ...line, gone: true }];
    const now = newOf.get(line.id);
    if (now?.cancelled && !untouched) return [{ ...now, changeLost: true }];
    const made = added.findIndex((l) => madeFrom(line, l, workshop));
    if (made >= 0) return added.splice(made, 1);
    return [(untouched && now) || line];
  });
  return {
    sessions: [...kept, ...added],
    shown: [...form.shown.filter((l) => !newOf.has(l.id)), ...news],
  };
}

/**
 * The sessions a save removes: an existing session whose line was removed by its ✕, and no other. A
 * cleared day or start is refused (`incompleteLine`). Each is asked about before anything is sent:
 * its bookings go with it.
 */
export function removedSessions(
  lines: readonly SessionLine[],
  existing: readonly ExistingSession[],
): ExistingSession[] {
  const kept = new Set(lines.map((l) => l.id));
  return existing.filter((s) => !kept.has(s.id));
}

const timesOf = (line: SessionLine, tz: string, durationMinutes: number | null) =>
  workshopSessionTimes({
    day: line.day,
    start: line.start,
    end: line.end || null,
    durationMinutes,
    tz,
  });

/** A line that is no session yet: its place in the form's list, from 1, and what it lacks. */
export interface IncompleteLine {
  number: number;
  missing: 'day' | 'start' | 'dayAndStart' | 'end';
}

/**
 * The first line a save could not send, for it lacks its day or its start; or its end, when the
 * Workshop's length from that start goes past midnight. Not one with nothing in it: a new line left
 * empty is skipped (its venue is the Workshop's, not a choice), and an old session that never had a
 * time stays as it is.
 */
export function incompleteLine(
  lines: readonly SessionLine[],
  existing: readonly ExistingSession[],
  tz: string,
  durationMinutes: number | null,
): IncompleteLine | null {
  const leftEmpty = (line: SessionLine) =>
    !line.day &&
    !line.start &&
    !line.end &&
    (line.id === null ||
      existing.some((s) => s.id === line.id && !s.startsAt && (s.venueId ?? '') === line.venueId));
  const index = lines.findIndex(
    (line) => !line.cancelled && !timesOf(line, tz, durationMinutes) && !leftEmpty(line),
  );
  const line = lines[index];
  if (!line) return null;
  const lacksDay = line.start ? 'day' : 'dayAndStart';
  const lacksTime = line.start ? 'end' : 'start';
  return { number: index + 1, missing: line.day ? lacksTime : lacksDay };
}

/**
 * The first line whose session would end before it starts, or as it starts: "14:00 to 13:00" is a typing
 * mistake. One that ends in the small hours ends the next day, and is right (`workshopSessionTimes`).
 */
export function lineEndingTooEarly(
  lines: readonly SessionLine[],
  tz: string,
  durationMinutes: number | null,
): SessionLine | null {
  const tooEarly = (line: SessionLine) => {
    const times = line.cancelled ? null : timesOf(line, tz, durationMinutes);
    return times !== null && Date.parse(times.endTime) <= Date.parse(times.startTime);
  };
  return lines.find(tooEarly) ?? null;
}

/**
 * The calls a save sends, in order: each line's update or creation, then the removals. A line with
 * no day or start sends nothing (`incompleteLine` refuses it unless it is empty). An existing line
 * is sent only when its times or its venue changed (`sessionWrite`), keeping its room unless
 * its venue changed.
 */
export function sessionEdits(
  lines: readonly SessionLine[],
  existing: readonly ExistingSession[],
  tz: string,
  durationMinutes: number | null,
  workshopVenueId: string,
): SessionCall[] {
  const byId = new Map(existing.map((s) => [s.id, s]));
  const calls: SessionCall[] = [];
  lines.forEach((line, index) => {
    // A cancelled line is locked: a save never sends it (ruling 527; the server refuses a move).
    if (line.cancelled) return;
    const times = timesOf(line, tz, durationMinutes);
    if (!times) return;
    const venueId = line.venueId || null;
    if (line.id === null) {
      // A new line with no venue takes the Workshop's (ruling 525), as the single session did.
      const venue = venueId ?? (workshopVenueId || null);
      calls.push({ method: 'POST', line: index, body: sessionWrite(times, null, venue, false)! });
      return;
    }
    // A line with an id exists on the server. One the page's list does not hold yet was created
    // by an earlier save whose reload has not landed: it is never posted again.
    const was = byId.get(line.id);
    if (!was) return;
    const body = sessionWrite(times, was, venueId, venueId !== (was.venueId ?? null));
    if (body) calls.push({ method: 'PATCH', line: index, sessionId: was.id, body });
  });
  for (const s of removedSessions(lines, existing)) {
    calls.push({ method: 'DELETE', sessionId: s.id });
  }
  return calls;
}

/** One call's answer, as far as a save needs it: the id a creation got. */
export type SentCall<F> = { ok: true; id?: string } | { ok: false; failure: F };

/**
 * Send the calls one after the other, and write each created session's id into its line at once.
 * A save that fails half-way keeps the form open with those ids, so saving again updates the
 * sessions already created instead of creating them twice: a creation is no longer an upsert.
 * The venue goes in too: a line with none was created in the Workshop's (ruling 525), and read as
 * "no venue" by the next save, it would take the session out of it.
 */
export async function applySessionEdits<F>(
  calls: readonly SessionCall[],
  lines: readonly SessionLine[],
  send: (call: SessionCall) => Promise<SentCall<F>>,
): Promise<{ lines: SessionLine[]; failure: F | null }> {
  const next = [...lines];
  for (const call of calls) {
    const sent = await send(call);
    if (!sent.ok) return { lines: next, failure: sent.failure };
    if (call.method === 'POST' && sent.id) {
      next[call.line] = {
        ...next[call.line]!,
        id: sent.id,
        venueId: call.body.venueId ?? '',
      };
    }
  }
  return { lines: next, failure: null };
}
