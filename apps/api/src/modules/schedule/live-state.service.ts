import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { addDays, dayStartUtcIso, DEFAULT_EVENT_TIMEZONE, zonedDay } from '@myclash/time';
import type { ProgrammeBlock } from '@myclash/types';
import { isLiveStatus } from '@myclash/types';
import type { ListBoard } from '@myclash/types/screen-board';
import { LIST_BOARD_ROUNDS, LIST_BOARD_RULES, listBoardOf } from '../matches/list-board';
import { SupabaseService } from '../supabase/supabase.service';
import { ROUND_CODE_EMBEDS, roundCodeFromMatchRow } from '../matches/round-code.helper';
import {
  boutSideLabels,
  sideNamesAndColours,
  TEAM_SIDE_EMBEDS,
  type BoutSideEmbeds,
} from '../matches/bout-side-labels';
// Value import, not `import type` — `import type` erases the DI metadata and
// the dependency arrives undefined at runtime.
import { OrganizationsService } from '../organizations/organizations.service';
import {
  isInsider,
  onlyPublicTournaments,
  type PublicReader,
} from '../../common/auth/competition-visibility';
import { isPublicEvent } from '../../common/auth/event-read-gate';
import { hiddenTournamentIds } from '../../common/auth/competition-visibility';
import { unknownZoneWarning } from '../../common/event-clock';
import { boardClock, selectProgrammeBlocks } from './select-programme-block';
import { BLOCK_ROW_SELECT, blockOfRow } from '../programme/block-row';
import { blockReader } from '../programme/estimated-parts';
import { firstWaiting, inPisteOrder, type PisteBout } from '../../workers/piste-queue';

/** A bout on the hall board; its board fields (`ListBoard`): a duel bout's pill (call 44). */
export interface LiveMatch extends ListBoard {
  id: string;
  /** The bout's code (`LSW-P4-M1`), never its stored label (`L1-PD-M01`). */
  roundCode: string;
  /** The Fighter's or the team's name; null while the side is not known. */
  redFighterName: string | null;
  blueFighterName: string | null;
  /** A team side's colour name, for its chip (call 6); null on a Fighter's side. */
  redColour: string | null;
  blueColour: string | null;
  scheduledAt: string | null;
  status: string;
  tournamentName: string | null;
  /** Live score — the public event home renders these on its Live Now cards. */
  redScore: number;
  blueScore: number;
}

export interface LiveLiceState {
  lice: { id: string; name: string; sortOrder: number };
  /**
   * The bout occupying this piste — `running` OR `paused` (see
   * `isLiveStatus`). A halt for a doctor call does not free the strip,
   * and readers that dropped paused bouts made pistes blink out of the
   * spectator boards mid-fight. Read `.status` to pick the cue.
   */
  runningMatch: LiveMatch | null;
  nextMatch: LiveMatch | null;
}

export interface LiveStateResponse {
  currentBlock: ProgrammeBlock | null;
  nextBlock: ProgrammeBlock | null;
  lices: LiveLiceState[];
  /**
   * The event's timezone. Block times are wall-clock `HH:MM` with no offset,
   * so every consumer that renders or subtracts them needs the zone they are
   * expressed in. The organiser's live banner used to compare them against a
   * browser-local `new Date()`, which reported "480 min left" for a block with
   * two hours to run whenever the viewer sat in a different zone.
   *
   * Always an IANA name: the zone the board picked its blocks by. An unknown
   * stored zone answers `DEFAULT_EVENT_TIMEZONE`.
   */
  timezone: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function eventNotFound(slug: string): NotFoundException {
  return new NotFoundException(`Event not found: ${slug}`);
}

/**
 * The answer for an Event the board cannot find, and for one this caller may
 * not see: the same answer, so the difference cannot reveal a draft (ruling 83).
 * An unknown slug is a 404; an unknown id is a board with no pistes.
 */
function unknownBoard(ref: string): LiveStateResponse {
  if (!UUID_RE.test(ref)) throw eventNotFound(ref);
  return { currentBlock: null, nextBlock: null, lices: [], timezone: DEFAULT_EVENT_TIMEZONE };
}

/** A bout still to be fought in a Tournament its organiser completed: it will not be. */
function isClosed(m: Record<string, unknown>): boolean {
  const phase = m['phases'] as { tournaments?: { status?: string } } | null;
  return phase?.tournaments?.status === 'completed';
}

/**
 * The next bout of a piste. Alice's bout is planned at 10:45, and at 10:46 it has not started: it is
 * still the next one, not the one of 10:52. The piste queue has that rule (`firstWaiting`), and leaves
 * apart a bout that was skipped. When it names none: a skipped bout of today, then the first of a
 * later day, then one with no time, then one left from an earlier day.
 */
function nextOnPiste(
  bouts: Record<string, unknown>[],
  startedToday: PisteBout[],
  isToday: (scheduledAt: unknown) => boolean,
  nowIso: string,
): Record<string, unknown> | null {
  const open = bouts.filter((m) => m['status'] !== 'scheduled' || !isClosed(m));
  const waiting = open.filter((m) => m['status'] === 'scheduled');
  const today = open.filter((m) => isToday(m['scheduled_at'])) as unknown as PisteBout[];
  const next = firstWaiting(inPisteOrder([...today, ...startedToday]));
  return (
    waiting.find((m) => m['id'] === next?.id) ??
    waiting.find((m) => isToday(m['scheduled_at'])) ??
    waiting.find((m) => !m['scheduled_at'] || (m['scheduled_at'] as string) >= nowIso) ??
    waiting[0] ??
    null
  );
}

/** The shape every PostgREST read returns, narrowed to what `orThrow` needs. */
interface ReadResult<T> {
  data: T | null;
  error: { message: string } | null;
}

@Injectable()
export class LiveStateService {
  private readonly logger = new Logger(LiveStateService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  /**
   * A refused query must not read as an empty one.
   *
   * Every read in this service used to destructure `{ data }` and drop
   * `error`. A failing matches query then yielded `[]`, and the venue's hall
   * display and the spectator app rendered EVERY piste as idle — with a 200.
   * This endpoint is the board a room full of people watches, so an outage it
   * reports is strictly better than an outage it hides.
   *
   * The message reaches the server log and not the caller: this route is
   * public, and 5xx bodies are scrubbed on the way out by design.
   */
  private orThrow<T>(res: ReadResult<T>, what: string): T | null {
    if (res.error) {
      throw new InternalServerErrorException(
        `live-state ${what} read failed: ${res.error.message}`,
      );
    }
    return res.data;
  }

  async getLiveState(eventIdOrSlug: string, reader: PublicReader): Promise<LiveStateResponse> {
    const nowIso = new Date().toISOString();

    const eventId = UUID_RE.test(eventIdOrSlug)
      ? eventIdOrSlug
      : await this.resolveSlug(eventIdOrSlug);

    const [eventRes, licesRes] = await Promise.all([
      this.supabase.service
        .from('events')
        // `status` and `organization_id` ride along on a read this method
        // already had to do, so gating the board costs no extra round-trip on
        // a route every hall display polls continuously.
        .select('start_date, timezone, status, organization_id, event_kind')
        .eq('id', eventId)
        .maybeSingle(),
      this.supabase.service
        .from('lices')
        .select('id, name, sort_order')
        .eq('event_id', eventId)
        .order('sort_order', { ascending: true }),
    ]);

    const eventRow = this.orThrow(eventRes as ReadResult<Record<string, unknown>>, 'event');
    // The board names every fighter currently on a piste. An event still being
    // built shows only to its club and its own staff, from the caller the guard
    // verified (rulings 81, 93); one answer also serves the bouts filter below.
    const organizationId = String(eventRow?.['organization_id']);
    const insider =
      eventRow !== null &&
      (await isInsider(
        { supabase: this.supabase, orgs: this.orgs },
        { id: eventId, organization_id: organizationId },
        reader,
      ));
    if (!eventRow || (!isPublicEvent(eventRow) && !insider)) {
      return unknownBoard(eventIdOrSlug);
    }
    const clock = boardClock(nowIso, eventRow['start_date'] as string | null, eventRow['timezone']);
    if (clock.unknownZone) this.logger.warn(unknownZoneWarning(eventId, eventRow['timezone']));
    if (clock.unknownFirstDay) {
      const firstDay = JSON.stringify(eventRow['start_date']);
      this.logger.warn(
        `Event ${eventId}: first day ${firstDay} is not a date; the board shows day 0`,
      );
    }

    const lices =
      this.orThrow(
        licesRes as ReadResult<{ id: string; name: string; sort_order: number }[]>,
        'lices',
      ) ?? [];

    const blocksRes = await this.supabase.service
      .from('event_programme_blocks')
      .select(BLOCK_ROW_SELECT)
      .eq('event_id', eventId)
      .eq('day_index', clock.dayIndex)
      .order('start_time', { ascending: true })
      .order('sort_order', { ascending: true });

    const blocksData = await this.visibleRows(
      this.orThrow(blocksRes as ReadResult<Record<string, unknown>[]>, 'programme blocks') ?? [],
      { id: eventId, ...(eventRow as Record<string, unknown>) },
      reader,
      insider,
    );
    const picked = selectProgrammeBlocks(
      blocksData.map((row) => blockOfRow(row, false)),
      clock.hhmm,
    );

    const liceIds = lices.map((l) => l.id);
    const [matchRows, startedToday] = await Promise.all([
      this.readBouts(liceIds, insider),
      this.readStartedAndOver(liceIds, nowIso, clock.zone),
    ]);
    const today = zonedDay(nowIso, clock.zone);
    const isToday = (at: unknown) => typeof at === 'string' && zonedDay(at, clock.zone) === today;

    const liceStates: LiveLiceState[] = lices.map((lice) => {
      const liceMatches = matchRows.filter((m) => m['lice_id'] === lice.id);
      // `running` wins over `paused` when a piste somehow carries both —
      // an operator who forgot to end a bout should see the one actually
      // being fought, not the stale halt.
      const runningMatch =
        liceMatches.find((m) => m['status'] === 'running') ??
        liceMatches.find((m) => isLiveStatus(m['status'] as string)) ??
        null;
      const over = startedToday.filter((m) => m.lice_id === lice.id);
      const nextMatch = nextOnPiste(liceMatches, over, isToday, nowIso);
      return {
        lice: { id: lice.id, name: lice.name, sortOrder: lice.sort_order },
        runningMatch: runningMatch ? this.mapLiveMatch(runningMatch) : null,
        nextMatch: nextMatch ? this.mapLiveMatch(nextMatch) : null,
      };
    });

    return {
      ...(await this.markedBlocks(eventId, blocksData, picked)),
      lices: liceStates,
      timezone: clock.zone,
    };
  }

  /**
   * The bouts the board may show on these pistes. A bout of a Tournament that
   * is not published, running or completed shows only to the Event's club and
   * its own staff, the `insider` (ruling 90); for anyone else it is left out in
   * SQL.
   */
  private async readBouts(liceIds: string[], insider: boolean): Promise<Record<string, unknown>[]> {
    if (liceIds.length === 0) return [];
    const onLices = this.supabase.service
      .from('matches')
      .select(
        'id,status,scheduled_at,started_at,match_number_label,lice_id,red_score,blue_score,' +
          // Each bout's board (slice 6, call 44): its round wins, current duel and copy.
          `${LIST_BOARD_ROUNDS},${LIST_BOARD_RULES},` +
          'red:registrations!matches_red_registration_id_fkey(id,persons(given_name,family_name)),' +
          'blue:registrations!matches_blue_registration_id_fkey(id,persons(given_name,family_name)),' +
          `${TEAM_SIDE_EMBEDS},` +
          // `!inner` all the way to the Tournament, for `onlyPublicTournaments`.
          'phases!inner(type,config_json,tournaments!inner(id,name,status,weapon)),' +
          ROUND_CODE_EMBEDS,
      )
      .in('lice_id', liceIds)
      .in('status', ['running', 'paused', 'scheduled']);
    const matchesRes = await (insider ? onLices : onlyPublicTournaments(onLices)).order(
      'scheduled_at',
      { ascending: true, nullsFirst: false },
    );
    // The read that mattered most: an unchecked failure here emptied every
    // piste on the board while still answering 200.
    return (this.orThrow(matchesRes as ReadResult<unknown[]>, 'matches') ??
      []) as unknown as Record<string, unknown>[];
  }

  /**
   * The bouts of these pistes started today and over. They only say which waiting bout was skipped
   * (`piste-queue.ts`), so no name is read and none is answered.
   */
  private async readStartedAndOver(
    liceIds: string[],
    nowIso: string,
    zone: string,
  ): Promise<Array<PisteBout & { lice_id: string }>> {
    if (liceIds.length === 0) return [];
    // `nowIso` comes from a Date and `zone` from eventZone: the day always reads.
    const day = zonedDay(nowIso, zone)!;
    const res = await this.supabase.service
      .from('matches')
      .select('id,lice_id,status,scheduled_at,started_at,match_number_label')
      .in('lice_id', liceIds)
      .eq('status', 'completed')
      .not('started_at', 'is', null)
      .gte('scheduled_at', dayStartUtcIso(day, zone)!)
      .lt('scheduled_at', dayStartUtcIso(addDays(day, 1)!, zone)!);
    return (this.orThrow(res as ReadResult<unknown[]>, 'started bouts') ?? []) as Array<
      PisteBout & { lice_id: string }
    >;
  }

  private async resolveSlug(slug: string): Promise<string> {
    const res = await this.supabase.service
      .from('events')
      .select('id')
      .eq('slug', slug)
      .maybeSingle();
    // Dropping `error` here turned every failure into "Event not found",
    // including PGRST116, which `maybeSingle` raises on two rows. A slug is
    // unique across MyClash since migration 0330 (ruling 1052); a failed read
    // still says why rather than 404ing a real event.
    const data = this.orThrow(res as ReadResult<{ id: string }>, 'event slug');
    if (!data) throw eventNotFound(slug);
    return data.id;
  }

  private mapLiveMatch(m: Record<string, unknown>): LiveMatch {
    const phases = m['phases'] as { tournaments?: { name?: string } } | null;
    return {
      id: m['id'] as string,
      roundCode: roundCodeFromMatchRow(m),
      ...sideNamesAndColours(boutSideLabels(m as BoutSideEmbeds<never>)),
      scheduledAt: (m['scheduled_at'] as string | null) ?? null,
      status: (m['status'] as string) ?? 'scheduled',
      tournamentName: phases?.tournaments?.name ?? null,
      redScore: (m['red_score'] as number | null) ?? 0,
      blueScore: (m['blue_score'] as number | null) ?? 0,
      ...listBoardOf(m),
    };
  }

  /**
   * The current and next blocks with their "estimated" mark (S4), read through the one mapper, last:
   * the live page may show a block whose part is not drawn yet. Read only when a block is answered:
   * most polls between bars answer none.
   */
  private async markedBlocks(
    eventId: string,
    rows: Record<string, unknown>[],
    picked: { current: ProgrammeBlock | null; next: ProgrammeBlock | null },
  ): Promise<{ currentBlock: ProgrammeBlock | null; nextBlock: ProgrammeBlock | null }> {
    if (!picked.current && !picked.next) return { currentBlock: null, nextBlock: null };
    const read = await blockReader(this.supabase.service, eventId);
    const rowOf = (block: ProgrammeBlock | null) =>
      block ? read(rows.find((row) => row['id'] === block.id)!) : null;
    return { currentBlock: rowOf(picked.current), nextBlock: rowOf(picked.next) };
  }

  /**
   * The blocks this reader may see: an outsider never sees a hidden (draft) Tournament's block,
   * the rule the programme read applies (ruling 129). Its label and its `competitionName` would
   * name the Tournament. An insider sees every block, as the bouts.
   */
  private async visibleRows(
    rows: Record<string, unknown>[],
    event: Record<string, unknown>,
    reader: PublicReader,
    insider: boolean,
  ): Promise<Record<string, unknown>[]> {
    if (insider || !rows.some((row) => row['competition_id'])) return rows;
    const hidden = await hiddenTournamentIds(
      { supabase: this.supabase, orgs: this.orgs },
      event as unknown as Parameters<typeof hiddenTournamentIds>[1],
      reader,
    );
    return rows.filter((row) => !hidden.has(row['competition_id'] as string));
  }
}
