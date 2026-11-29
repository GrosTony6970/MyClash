/**
 * "Next up" names her team (slice 1c-2b, call 10). Léa fights for Lyon Blades at the Spring Open
 * and alone at the Autumn Cup: the team bout carries the team's name, her own bout none. Rows in
 * me-events.drafts.fixtures.ts; `getSchedule` is the fixtures' double, with a team on one bout.
 */
import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { clubMember, meController, scheduleDouble, signedIn } from './me-events.drafts.fixtures';

describe('/me/upcoming names her team', () => {
  it("carries the team's name on a team bout and none on her own", async () => {
    const schedule = scheduleDouble();
    const answer = schedule.getMockImplementation()!;
    schedule.mockImplementation(async (eventId: string) => {
      const read = await answer(eventId);
      const teamName = eventId === 'e-pub' ? 'Lyon Blades' : null;
      return { ...read, matches: read.matches.map((m) => ({ ...m, teamName })) };
    });
    const read = await meController(mockSupabase(clubMember()), schedule).upcoming(
      signedIn as never,
      '20',
    );
    expect(read.items.map((item) => [item.eventId, item.teamName])).toEqual([
      ['e-pub', 'Lyon Blades'],
      ['e-draft', null],
    ]);
  });
});
