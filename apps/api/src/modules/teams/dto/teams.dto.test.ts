/**
 * The members body's `accept` list ("Save and accept", slice 7a Call 15) and the body of "Accept as
 * it is": the findings as shown (ruling 1080), one per kind, so at most as many as there are kinds
 * (the one owner of the bounds, Call 40).
 */
import { TEAM_RULE_KINDS } from '@myclash/types/team-rules';
import { describe, expect, it } from 'vitest';
import { AcceptTeamRulesDto, DrawTeamsDto, ReplaceTeamMembersDto } from './teams.dto';

const shown = (kind: string, over: Record<string, unknown> = {}) => ({
  kind,
  status: 'breaks',
  numbers: { best: 2, min: 3 },
  personIds: [],
  ...over,
});
const body = (accept: unknown[]) => ({
  size: 1,
  seats: [],
  reserves: [],
  captainPersonId: null,
  expected: { size: 1, members: [] },
  accept,
});

/** The body of "Accept as it is": the findings, and the roster they were shown for. */
const acceptBody = (findings: unknown[]) => ({ findings, expected: { size: 1, members: [] } });

describe.each([
  ['"Save and accept"', (list: unknown[]) => ReplaceTeamMembersDto.schema.safeParse(body(list))],
  ['"Accept as it is"', (list: unknown[]) => AcceptTeamRulesDto.schema.safeParse(acceptBody(list))],
])('the findings of %s', (_, parse) => {
  const ok = (list: unknown[]) => parse(list).success;

  it('takes one of each kind, and refuses a kind twice or outside the closed list', () => {
    const each = TEAM_RULE_KINDS.map((kind) => shown(kind));
    expect(ok(each)).toBe(true);
    expect(ok([...each, shown('size')])).toBe(false);
    expect(ok([shown('size'), shown('size')])).toBe(false);
    expect(ok([shown('age')])).toBe(false);
  });

  it('asks for the finding whole: a kind alone is no longer an acceptance', () => {
    expect(ok(['club_same'])).toBe(false);
    for (const part of ['status', 'numbers', 'personIds']) {
      expect(ok([shown('club_same', { [part]: undefined })]), part).toBe(false);
    }
    expect(ok([shown('club_same', { status: 'missing' })])).toBe(true);
    expect(ok([shown('club_same', { status: 'meets' })])).toBe(false);
    expect(ok([shown('member_rating', { personIds: ['Anna'] })])).toBe(false);
  });
});

// Postgres reads a uuid in either case; what was read is compared as text.
it('the ids of what was read are taken in capitals too, as the database answers them', () => {
  const id = '3f2a9c1e-0b7d-4e55-9a10-5c2b8e7d4f61';
  const expected = {
    size: 1,
    members: [{ personId: id.toUpperCase(), position: 1, captain: false }],
  };
  const sent = [shown('member_rating', { personIds: [id.toUpperCase()] })];
  const accepted = AcceptTeamRulesDto.schema.parse({ findings: sent, expected });
  const saved = ReplaceTeamMembersDto.schema.parse({ ...body(sent), expected });
  expect(accepted.expected.members[0]!.personId).toBe(id);
  expect(accepted.findings[0]!.personIds).toEqual([id]);
  expect(saved.expected.members[0]!.personId).toBe(id);
  expect(saved.accept![0]!.personIds).toEqual([id]);
});

it('"Accept as it is" needs one finding at least; a save may accept none', () => {
  expect(AcceptTeamRulesDto.schema.safeParse(acceptBody([])).success).toBe(false);
  expect(ReplaceTeamMembersDto.schema.safeParse(body([])).success).toBe(true);
});

// Without it, a finding that names nobody accepts a team the organiser never saw.
it('"Accept as it is" asks for the roster the findings were shown for', () => {
  const findings = [shown('club_same')];
  const paths = (sent: unknown) =>
    AcceptTeamRulesDto.schema.safeParse(sent).error?.issues.map((issue) => issue.path.join('.'));
  expect(paths(acceptBody(findings))).toBeUndefined();
  expect(paths({ findings })).toEqual(['expected']);
  expect(paths({ findings, expected: { size: 1 } })).toEqual(['expected.members']);
  expect(paths({ findings, expected: { members: [] } })).toEqual(['expected.size']);
});

describe('the members body', () => {
  const ANNA = '77777777-7777-4777-8777-777777777777';
  const BEN = '88888888-8888-4888-8888-888888888888';
  const body = (over: Record<string, unknown> = {}) => ({
    size: 3,
    seats: [{ position: 1, personId: ANNA }],
    reserves: [BEN],
    captainPersonId: BEN,
    expected: { size: 3, members: [{ personId: ANNA, position: 1, captain: false }] },
    ...over,
  });
  const issues = (sent: unknown) => {
    const parsed = ReplaceTeamMembersDto.schema.safeParse(sent);
    return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
  };

  it('takes seats, Reserves and a Captain among them, or no Captain', () => {
    expect(issues(body())).toEqual([]);
    expect(issues(body({ captainPersonId: null, seats: [], reserves: [] }))).toEqual([]);
  });

  it('refuses a seat number twice, a Person twice, and a Captain not named', () => {
    const twice = [
      { position: 1, personId: ANNA },
      { position: 1, personId: BEN },
    ];
    expect(issues(body({ seats: twice, reserves: [] }))).toEqual(['seats']);
    expect(issues(body({ reserves: [ANNA] }))).toEqual(['reserves', 'captainPersonId']);
    expect(issues(body({ captainPersonId: '99999999-9999-4999-8999-999999999999' }))).toEqual([
      'captainPersonId',
    ]);
  });

  it('refuses what is out of its own range, a field unknown, a field missing', () => {
    expect(issues(body({ size: 11 }))).toEqual(['size']);
    expect(issues(body({ seats: [{ position: 0, personId: ANNA }] }))).toEqual([
      'seats.0.position',
    ]);
    expect(issues(body({ reserves: ['not-a-uuid'], captainPersonId: null }))).toEqual([
      'reserves.0',
    ]);
    expect(issues(body({ logoUrl: null }))).toEqual(['']);
    expect(issues({ size: 3, seats: [], reserves: [] })).toEqual(['captainPersonId', 'expected']);
  });

  // The roster the screen loaded (0342): without it a stale save would be taken in silence.
  it('asks for the roster as read: a Reserve has no number, each mark is said', () => {
    const read = (member: Record<string, unknown>) =>
      issues(body({ expected: { size: 3, members: [member] } }));
    expect(read({ personId: ANNA, position: null, captain: true })).toEqual([]);
    expect(read({ personId: ANNA, position: null })).toEqual(['expected.members.0.captain']);
    expect(read({ personId: ANNA, captain: true })).toEqual(['expected.members.0.position']);
    expect(issues(body({ expected: undefined }))).toEqual(['expected']);
    expect(issues(body({ expected: null }))).toEqual(['expected']);
  });

  // The database judges what depends on the size, so each of its refusals can fire (call 4).
  it('leaves a seat above the size, and seats with Reserves over 10, to the database', () => {
    expect(issues(body({ size: 1, seats: [{ position: 4, personId: ANNA }] }))).toEqual([]);
    const ten = Array.from({ length: 10 }, (_, i) => `${i}0000000-0000-4000-8000-000000000000`);
    expect(issues(body({ size: 10, seats: [], reserves: ten, captainPersonId: null }))).toEqual([]);
  });
});

/** "Draw teams" (slice 5): the people ticked, each once, 1 to 200, in one of two modes. */
describe('DrawTeamsDto', () => {
  const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
  // `locale` null: the body has none.
  const draw = (personIds: string[], mode = 'order', locale: string | null = 'en') =>
    DrawTeamsDto.schema.safeParse({ personIds, mode, ...(locale === null ? {} : { locale }) })
      .success;

  it('takes 1 to 200 people, each once', () => {
    expect(draw([id(1)])).toBe(true);
    expect(draw(Array.from({ length: 200 }, (_, i) => id(i)))).toBe(true);
    expect(draw([])).toBe(false);
    expect(draw(Array.from({ length: 201 }, (_, i) => id(i)))).toBe(false);
  });

  it('takes an id in capitals as the same person: who is on a team is compared as text', () => {
    const anna = '3f2a9c1e-0b7d-4e55-9a10-5c2b8e7d4f61';
    const sent = { personIds: [anna.toUpperCase()], mode: 'order', locale: 'en' };
    expect(DrawTeamsDto.schema.parse(sent).personIds).toEqual([anna]);
    expect(draw([anna, anna.toUpperCase()])).toBe(false);
  });

  it('refuses a Person ticked twice, and a mode it does not know', () => {
    expect(draw([id(1), id(2), id(1)])).toBe(false);
    expect(draw([id(1)], 'random')).toBe(true);
    expect(draw([id(1)], 'rating')).toBe(false);
  });

  it("takes the organiser's language, one MyClash speaks, and needs it (ruling 1425)", () => {
    expect(draw([id(1)], 'order', 'fr')).toBe(true);
    expect(draw([id(1)], 'order', 'de')).toBe(false);
    expect(draw([id(1)], 'order', null)).toBe(false);
  });
});
