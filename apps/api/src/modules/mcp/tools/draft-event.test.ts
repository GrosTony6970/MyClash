import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import { CHAT_CITY_MAX, draftEvent, type DraftEventArgs } from './draft-event';
import {
  caller,
  createEvent,
  getClient,
  harness,
  id,
  key,
  LYON,
  LYON_OPEN,
  PARIS_HEMA,
  PARIS,
  resetWorld,
  SALLE_LYON,
  world,
} from './draft-event.test-helper';
import { answer, confirmation } from './mcp-answer';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { openConfirmation, sealConfirmation } from './write-confirmation';

const MAINTENANCE = 'MyClash is in maintenance: nothing can change right now.';

let current: ReturnType<typeof harness>;

const LYON_OPEN_ARGS: DraftEventArgs = {
  name: 'Lyon Open 2027',
  startDate: '2027-02-13',
  endDate: '2027-02-14',
  city: 'Lyon',
  country: 'FR',
};

/** `draft_event` run as the MCP server runs it: its text, checked to hold no raw id. */
async function run(args: DraftEventArgs) {
  const result = await answer('draft_event', () => draftEvent(args, caller, current.deps));
  expectNoRawIds(result);
  const text = (result.content[0] as { text: string }).text;
  return { isError: result.isError === true, text };
}

async function refusal(args: DraftEventArgs): Promise<string> {
  const { isError, text } = await run(args);
  expect(isError).toBe(true);
  return text;
}

beforeEach(() => {
  resetWorld();
  current = harness();
});

describe('draft_event', () => {
  it('refuses in maintenance, before it reads anything else', async () => {
    world.readOnly = true;
    current = harness();
    expect(await refusal(LYON_OPEN_ARGS)).toBe(MAINTENANCE);
    expect(queriedTables(current.supabase.from)).toEqual(['feature_flags']);
  });

  it("answers the Event in words, with the club's name and every default, and saves nothing", async () => {
    const { isError, text } = await run(LYON_OPEN_ARGS);
    expect(isError).toBe(false);
    const body = JSON.parse(text) as { event: unknown; confirmation: string; expiresAt: string };
    expect(body.event).toEqual({
      name: 'Lyon Open 2027',
      slug: 'lyon-open-2027',
      startDate: '2027-02-13',
      endDate: '2027-02-14',
      city: 'Lyon',
      country: 'FR',
      timezone: 'Europe/Paris',
      kind: 'standard',
      status: 'draft',
      club: 'Salle Lyon',
    });
    expect(openConfirmation(key, body.confirmation, caller, Date.now(), 'event')).toMatchObject({
      orgId: LYON,
      name: 'Lyon Open 2027',
      slug: 'lyon-open-2027',
      city: 'Lyon',
      country: 'FR',
      timezone: 'Europe/Paris',
      eventKind: 'standard',
    });
    expect(current.supabase.writes).toEqual([]);
    expect(createEvent).not.toHaveBeenCalled();
    expect(getClient).not.toHaveBeenCalled();
  });

  it("reads the person's clubs at admin and above, by the person", async () => {
    await run(LYON_OPEN_ARGS);
    expect(selectsFor(current.supabase.from, 'organization_members')).toEqual([
      'organization_id, organizations(name, slug)',
    ]);
    expect(filtersFor(current.supabase.from, 'organization_members', 'eq')).toEqual([
      ['user_id', caller.userId],
    ]);
    expect(filtersFor(current.supabase.from, 'organization_members', 'in')).toEqual([
      ['role', ['admin', 'owner']],
    ]);
  });

  it('keeps the given address, the canonical time zone and the kind', async () => {
    const { text } = await run({
      ...LYON_OPEN_ARGS,
      slug: 'lyon-2027',
      timezone: 'europe/brussels',
      kind: 'test',
    });
    const body = JSON.parse(text) as { event: Record<string, unknown> };
    expect(body.event).toMatchObject({
      slug: 'lyon-2027',
      timezone: 'Europe/Brussels',
      kind: 'test',
    });
  });

  it('refuses a person who is an admin of no club (an editor is not)', async () => {
    world.members = world.members.filter((m) => m !== SALLE_LYON);
    current = harness();
    expect(await refusal(LYON_OPEN_ARGS)).toBe(
      "Only a club's admins can create an Event, and you are an admin of none.",
    );
  });

  it('asks which club when the person is an admin of several', async () => {
    world.members = [SALLE_LYON, PARIS_HEMA];
    current = harness();
    expect(await refusal(LYON_OPEN_ARGS)).toBe(
      'Which club? You are an admin of Salle Lyon, Paris HEMA.',
    );
  });

  it.each([
    ['its address', 'paris-hema'],
    ['its name, case and accents aside', 'PÂRIS hema'],
  ])('takes the club named by %s', async (_by, club) => {
    world.members = [SALLE_LYON, PARIS_HEMA];
    current = harness();
    const { text } = await run({ ...LYON_OPEN_ARGS, club });
    const body = JSON.parse(text) as { event: { club: string }; confirmation: string };
    expect(body.event.club).toBe('Paris HEMA');
    expect(openConfirmation(key, body.confirmation, caller, Date.now(), 'event')?.orgId).toBe(
      PARIS,
    );
  });

  it("asks which club when two of the person's clubs fold to the name, and takes the address", async () => {
    const sud = { ...PARIS_HEMA, organization_id: id(13) };
    world.members = [PARIS_HEMA, { ...sud, organizations: { name: 'Pâris Hema', slug: 'ph-sud' } }];
    current = harness();
    expect(await refusal({ ...LYON_OPEN_ARGS, club: 'paris hema' })).toBe(
      'Which club? Several of yours have that name: Paris HEMA (paris-hema), Pâris Hema (ph-sud). ' +
        'Give its web address.',
    );
    const { text } = await run({ ...LYON_OPEN_ARGS, club: 'ph-sud' });
    const body = JSON.parse(text) as { confirmation: string };
    expect(openConfirmation(key, body.confirmation, caller, Date.now(), 'event')?.orgId).toBe(
      id(13),
    );
  });

  it('refuses a club the person is no admin of, and lists theirs', async () => {
    expect(await refusal({ ...LYON_OPEN_ARGS, club: 'Lille AMHE' })).toBe(
      'You are not an admin of a club "Lille AMHE". Yours: Salle Lyon.',
    );
  });

  it("refuses an address another club's Event holds, with a free one, naming no Event", async () => {
    const text = await refusal({ ...LYON_OPEN_ARGS, slug: 'open-2027' });
    expect(text).toBe(
      'Another Event already uses the web address "open-2027". Try "open-2027-salle-lyon".',
    );
    expect(text).not.toContain('Paris');
    expect(filtersFor(current.supabase.from, 'events', 'eq')).toContainEqual(['slug', 'open-2027']);
  });

  it('refuses an Event that ends before it starts', async () => {
    expect(await refusal({ ...LYON_OPEN_ARGS, endDate: '2027-02-12' })).toBe(
      'The Event cannot end before it starts.',
    );
  });

  it("refuses what the create's own schema refuses, by field", async () => {
    expect(await refusal({ ...LYON_OPEN_ARGS, startDate: '2027-02-30' })).toBe(
      'MyClash cannot create this Event: startDate: Invalid ISO date; startDate: Not a calendar day.',
    );
    expect(await refusal({ ...LYON_OPEN_ARGS, timezone: 'Lyon/Centre' })).toBe(
      'MyClash cannot create this Event: timezone: Not an IANA time zone.',
    );
  });

  it('asks for an address when the name makes none', async () => {
    expect(await refusal({ ...LYON_OPEN_ARGS, name: '¡¡ !!' })).toBe(
      'MyClash cannot make a web address from this name: give one (`slug`).',
    );
  });
});

describe("draft_event's confirmation", () => {
  // The worst case: every field at its cap, the name and the city of characters JSON writes in six
  // bytes each (`\u0001`), the longest time zone the input takes.
  it('stays under the cap of `confirmation` at its largest', () => {
    const worst = {
      ...LYON_OPEN,
      sub: id(90),
      cid: id(91),
      name: '\u0001'.repeat(200),
      city: '\u0001'.repeat(CHAT_CITY_MAX),
      slug: 'a'.repeat(100),
      timezone: 'z'.repeat(64),
    };
    const { token } = sealConfirmation(key, worst, Date.now());
    expect(token.length).toBeLessThanOrEqual(4096);
    expect(confirmation.safeParse(token).success).toBe(true);
  });
});
