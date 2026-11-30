/**
 * "Next up" reads each Event apart (ruling 1143). Léa, a member of the club, fights at the Spring
 * Open and the Autumn Cup. When the Autumn Cup's schedule cannot be read, she still sees her
 * Spring Open bout, and the answer says some Events are missing. Rows in
 * me-events.drafts.fixtures.ts; `getSchedule` is the fixtures' double.
 */
import 'reflect-metadata';
import { Logger, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { myUpcoming } from '../mcp/tools/my-upcoming';
import { clubMember, meController, scheduleDouble, signedIn } from './me-events.drafts.fixtures';
import { MeEventsService } from './me-events.service';

let db: ReturnType<typeof mockSupabase>;
let upcomingOf: ReturnType<typeof scheduleDouble>;
let warn: ReturnType<typeof vi.spyOn>;

/** The Autumn Cup's schedule read fails with `failure`; the other Events answer as the double. */
function autumnFailsWith(failure: Error) {
  const answer = upcomingOf.getMockImplementation()!;
  upcomingOf.mockImplementation(async (eventId: string) => {
    if (eventId === 'e-draft') throw failure;
    return answer(eventId);
  });
}

const upcoming = () => meController(db, upcomingOf).upcoming(signedIn as never, '20');

beforeEach(() => {
  db = mockSupabase(clubMember());
  upcomingOf = scheduleDouble();
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  warn.mockRestore();
});

describe('/me/upcoming keeps each Event apart (ruling 1143)', () => {
  it('answers every Event with partial false when every read answers', async () => {
    const answer = await upcoming();
    expect(answer.items.map((item) => item.eventId)).toEqual(['e-pub', 'e-draft']);
    expect(answer.partial).toBe(false);
  });

  it("keeps the other Events' items when one Event's read fails, and says so", async () => {
    autumnFailsWith(new Error('pool bars read failed: boom'));
    const answer = await upcoming();
    expect(answer.items.map((item) => item.eventId)).toEqual(['e-pub']);
    expect(answer.partial).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      'Next up: Event e-draft not read, left out: pool bars read failed: boom',
    );
  });

  // A failed read of the Pool bars fails the schedule in our words (`databaseFailed`, call 19): a
  // failure, not a race.
  it("keeps the other Events' items when one Event's Pool bars cannot be read", async () => {
    autumnFailsWith(new OwnWordsError('the read of event_programme_blocks: no code'));
    const answer = await upcoming();
    expect(answer.items.map((item) => item.eventId)).toEqual(['e-pub']);
    expect(answer.partial).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      'Next up: Event e-draft not read, left out: the read of event_programme_blocks: no code',
    );
  });

  it('leaves out an Event deleted between the two reads without a word', async () => {
    autumnFailsWith(new NotFoundException('Event not found'));
    const answer = await upcoming();
    expect(answer.items.map((item) => item.eventId)).toEqual(['e-pub']);
    expect(answer.partial).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('my_upcoming keeps each Event apart too (ruling 1143)', () => {
  it("keeps the other Events' bouts and tells the model some Events are missing", async () => {
    autumnFailsWith(new Error('boom'));
    const supabase = { service: db.service };
    const service = new MeEventsService(
      supabase as never,
      { getSchedule: upcomingOf } as never,
      new OrganizationsService(supabase as never),
    );
    const caller = { userId: 'u-lea', email: 'lea@example.test', clientId: 'c' };
    const answer = await myUpcoming(caller, { meEvents: service } as never, 5);
    expect(answer.upcoming.map((bout) => bout.eventSlug)).toEqual(['spring-open']);
    expect(answer).toMatchObject({ partial: true, note: 'Some Events could not be read.' });
  });
});
