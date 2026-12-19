import { BadRequestException, ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../../common/testing/failing-call';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  writesTo,
} from '../../../common/testing/supabase-chain';
import { END_BEFORE_START } from '../../events/date-window';
import { applyDraft, rejectDraft } from './apply-draft';
import {
  caller,
  createdRow,
  createEvent,
  getClient,
  harness,
  id,
  LYON,
  NEW_EVENT,
  PARIS_OPEN,
  resetWorld,
  sealEvent,
  world,
} from './draft-event.test-helper';
import { answer } from './mcp-answer';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { runOnePerEvent } from './one-write-per-event';
import { CONFIRMATION_TTL_MS } from './write-confirmation';

const MAINTENANCE = 'MyClash is in maintenance: nothing can change right now.';
const STALE = 'This confirmation is not valid any more. Ask for the draft again.';
const GENERIC = 'MyClash could not answer this. Try again later.';
const TAKEN =
  'Another Event already uses the web address "lyon-open-2027". Try "lyon-open-2027-2".';

let current: ReturnType<typeof harness>;

/** A tool run as the MCP server runs it: its text, checked to hold no raw id. */
async function run(tool: 'apply_draft' | 'reject_draft', token: string) {
  const fn = tool === 'apply_draft' ? applyDraft : rejectDraft;
  const result = await answer(tool, () => fn(token, caller, current.deps));
  expectNoRawIds(result);
  const text = (result.content[0] as { text: string }).text;
  return { isError: result.isError === true, text };
}

const LYON_OPEN_WORDS = {
  name: 'Lyon Open',
  slug: 'lyon-open-2027',
  startDate: '2027-02-13',
  endDate: '2027-02-14',
  city: 'Lyon',
  country: 'FR',
  timezone: 'Europe/Paris',
  kind: 'standard',
  status: 'draft',
};

/** The 409 `createEvent` throws for a taken address (`eventSlugTakenRefusal`'s shape). */
const taken = () =>
  new ConflictException({
    code: 'event_slug_taken',
    message: TAKEN,
    suggestion: 'lyon-open-2027-2',
  });

beforeEach(() => {
  resetWorld();
  createEvent.mockResolvedValue(createdRow());
  current = harness();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("apply_draft with draft_event's confirmation", () => {
  it('refuses in maintenance, before it opens the token or reads anything else', async () => {
    world.readOnly = true;
    current = harness();
    expect(await run('apply_draft', sealEvent())).toEqual({ isError: true, text: MAINTENANCE });
    expect(queriedTables(current.supabase.from)).toEqual(['feature_flags']);
    expect(getClient).not.toHaveBeenCalled();
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('creates the Event as it was shown, by the person, and answers it in words', async () => {
    const { isError, text } = await run('apply_draft', sealEvent());
    expect(isError).toBe(false);
    expect(JSON.parse(text)).toEqual({ result: 'Created', event: LYON_OPEN_WORDS });
    expect(createEvent).toHaveBeenCalledTimes(1);
    expect(createEvent).toHaveBeenCalledWith(
      LYON,
      {
        name: 'Lyon Open',
        slug: 'lyon-open-2027',
        startDate: '2027-02-13',
        endDate: '2027-02-14',
        city: 'Lyon',
        country: 'FR',
        timezone: 'Europe/Paris',
        eventKind: 'standard',
      },
      caller.userId,
    );
  });

  it('writes one audit row naming the app', async () => {
    await run('apply_draft', sealEvent());
    expect(writesTo(current.supabase, 'audit_log').map((w) => w.row)).toEqual([
      {
        actor_user_id: caller.userId,
        action: 'event.created',
        entity_type: 'event',
        entity_id: NEW_EVENT,
        payload_json: {
          via: 'mcp',
          clientId: caller.clientId,
          clientName: 'Claude',
          slug: 'lyon-open-2027',
        },
      },
    ]);
  });

  it('answers the Event created when its audit row is not written, and logs it', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const failed = failCall(current.supabase.from, { table: 'audit_log', verb: 'insert' });
    const { isError, text } = await run('apply_draft', sealEvent());
    expect(failed()).toBe(true);
    expect(isError).toBe(false);
    expect(JSON.parse(text)).toEqual({ result: 'Created', event: LYON_OPEN_WORDS });
    expect(warn).toHaveBeenCalledWith(
      'event created, audit row not written: connection_failure (08006)',
    );
  });

  it('refuses a person who is no admin of the club any more', async () => {
    createEvent.mockRejectedValue(new ForbiddenException('Requires admin role or higher'));
    expect(await run('apply_draft', sealEvent())).toEqual({
      isError: true,
      text: "Only the club's admins can create an Event there, and you are not one.",
    });
    expect(writesTo(current.supabase, 'audit_log')).toEqual([]);
  });

  it('answers "Already created" to a second yes, the Event as it is', async () => {
    world.events = [PARIS_OPEN, createdRow({ status: 'published' })];
    current = harness();
    createEvent.mockRejectedValue(taken());
    const { isError, text } = await run('apply_draft', sealEvent());
    expect(isError).toBe(false);
    expect(JSON.parse(text)).toEqual({
      result: 'Already created',
      event: { ...LYON_OPEN_WORDS, status: 'published' },
    });
    expect(selectsFor(current.supabase.from, 'events')).toEqual([
      'name, slug, start_date, end_date, city, country, timezone, event_kind, status, ' +
        'organization_id, created_by_user_id',
    ]);
    expect(filtersFor(current.supabase.from, 'events', 'eq')).toEqual([['slug', 'lyon-open-2027']]);
    expect(writesTo(current.supabase, 'audit_log')).toEqual([]);
  });

  it.each([
    ['someone else of the club made it in between', { created_by_user_id: id(14) }],
    ['another club holds it', { organization_id: id(11) }],
    ['the person made another Event there', { name: 'Lyon Cup' }],
    ['it has other dates', { start_date: '2027-03-13', end_date: '2027-03-14' }],
  ])('refuses the taken address when %s, naming no Event', async (_case, over) => {
    world.events = [createdRow(over)];
    current = harness();
    createEvent.mockRejectedValue(taken());
    expect(await run('apply_draft', sealEvent())).toEqual({ isError: true, text: TAKEN });
  });

  it("speaks a 400's own words, and fails generically on any other conflict", async () => {
    createEvent.mockRejectedValue(new BadRequestException(END_BEFORE_START));
    expect(await run('apply_draft', sealEvent())).toEqual({
      isError: true,
      text: 'MyClash cannot create this Event: The Event cannot end before it starts.',
    });
    createEvent.mockRejectedValue(new ConflictException({ code: 'other', message: 'x' }));
    expect(await run('apply_draft', sealEvent())).toEqual({ isError: true, text: GENERIC });
  });

  it('adds no second period to a 400 that already ends with one', async () => {
    createEvent.mockRejectedValue(new BadRequestException('The city is too long.'));
    expect(await run('apply_draft', sealEvent())).toEqual({
      isError: true,
      text: 'MyClash cannot create this Event: The city is too long.',
    });
  });

  it('refuses an expired confirmation and one for another person', async () => {
    const expired = sealEvent({}, Date.now() - CONFIRMATION_TTL_MS);
    expect(await run('apply_draft', expired)).toEqual({ isError: true, text: STALE });
    expect(await run('apply_draft', sealEvent({ sub: id(99) }))).toEqual({
      isError: true,
      text: STALE,
    });
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('runs two yeses one after the other, so the second finds the address taken', async () => {
    let inFlight = 0;
    let most = 0;
    let made = false;
    createEvent.mockImplementation(async () => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      if (made) throw taken();
      made = true;
      return createdRow();
    });
    world.events = [createdRow()];
    current = harness();
    const token = sealEvent();
    const [first, second] = await Promise.all([
      run('apply_draft', token),
      run('apply_draft', token),
    ]);
    expect(most).toBe(1);
    expect(JSON.parse(first.text).result).toBe('Created');
    expect(JSON.parse(second.text).result).toBe('Already created');
  });

  // An address may be spelled like an Event's id: the creation's key has a prefix of its own, so
  // it never waits behind a write at that Event, nor holds one up.
  it("does not wait behind a write at an Event whose id is the address's spelling", async () => {
    let release!: () => void;
    const held = runOnePerEvent(id(1), () => new Promise<void>((r) => (release = r)));
    const done = run('apply_draft', sealEvent({ slug: id(1) }));
    const first = await Promise.race([
      done.then(() => 'created'),
      new Promise((resolve) => setTimeout(() => resolve('waiting'), 50)),
    ]);
    release();
    await held;
    await done;
    expect(first).toBe('created');
  });
});

describe("reject_draft with draft_event's confirmation", () => {
  it('answers that nothing was saved, and writes nothing', async () => {
    const { isError, text } = await run('reject_draft', sealEvent());
    expect(isError).toBe(false);
    expect(JSON.parse(text)).toEqual({
      result: 'Rejected',
      note: 'Nothing was saved: the Event was not created.',
    });
    expect(current.supabase.writes).toEqual([]);
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('refuses in maintenance first', async () => {
    world.readOnly = true;
    current = harness();
    expect(await run('reject_draft', sealEvent())).toEqual({ isError: true, text: MAINTENANCE });
    expect(queriedTables(current.supabase.from)).toEqual(['feature_flags']);
  });
});
