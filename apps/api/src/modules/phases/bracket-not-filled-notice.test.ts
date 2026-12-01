import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { tellBracketNotFilled } from './bracket-not-filled-notice';
import { MatchCompletionService } from './match-completion.service';

/**
 * The branches of the bracket notice (ruling 1176) its own tests by the completion's door do not
 * reach: one organiser's send that fails, a Tournament deleted meanwhile, an Event with no club.
 * Each is a line of the log in our words, and nothing is thrown.
 */
const TOURNAMENT = {
  id: 't-1',
  name: 'Longsword Open',
  event_id: 'event-1',
  events: { organization_id: 'org-1', organizations: { slug: 'blue-club' } },
};

async function tell(tournament: unknown, send: (job: { userId: string }) => Promise<void>) {
  const lines: string[] = [];
  const supabase = mockSupabase(
    {
      tournaments: { data: tournament as never, error: null },
      organization_members: {
        rows: ['u-owner', 'u-admin', 'u-second'].map((user_id) => ({
          organization_id: 'org-1',
          user_id,
          role: 'admin',
        })),
      },
    },
    { account_emails: () => ({ data: [], error: null }) },
  );
  const sendImmediate = vi.fn(send);
  await tellBracketNotFilled(
    {
      supabase: supabase as never,
      notifications: { sendImmediate } as never,
      logger: {
        warn: (line: unknown) => lines.push(String(line)),
        error: (line: unknown) => lines.push(String(line)),
      } as never,
      domain: 'myclash.test',
    },
    't-1',
  );
  return { lines, told: sendImmediate.mock.calls.map(([job]) => job.userId) };
}

describe('the notice of a bracket that could not fill itself', () => {
  it('one send that fails does not stop the others, and the log says how many', async () => {
    const { lines, told } = await tell(TOURNAMENT, ({ userId }) =>
      userId === 'u-owner' ? Promise.reject(new Error('redis at 10.0.0.7')) : Promise.resolve(),
    );

    expect(told).toEqual(['u-owner', 'u-admin', 'u-second']);
    expect(lines).toEqual([
      'The bracket notice of Tournament t-1 was not sent to 1 of 3 organisers: Error',
    ]);
  });

  it.each([
    ['the Tournament is gone', null],
    ['the Tournament came without its club', { ...TOURNAMENT, events: null }],
    [
      'the Tournament came without its club',
      { ...TOURNAMENT, events: { organization_id: 'org-1', organizations: null } },
    ],
  ])('%s: nobody is told, and the log says so', async (why, tournament) => {
    const { lines, told } = await tell(tournament, () => Promise.resolve());

    expect(told).toEqual([]);
    expect(lines).toEqual([`The bracket notice of Tournament t-1 was not sent: ${why}`]);
  });
});

describe('a completion with no notice service', () => {
  it('says that nobody was told', async () => {
    const lines: string[] = [];
    const service = new MatchCompletionService({} as never, {} as never);
    const own = (service as unknown as { logger: Record<string, unknown> }).logger;
    own['error'] = (line: unknown) => lines.push(String(line));
    own['warn'] = (line: unknown) => lines.push(String(line));

    await (
      service as unknown as {
        bracketNotFilled(match: string, tournament: string, fault: unknown): Promise<void>;
      }
    ).bracketNotFilled('m-1', 't-1', new TypeError('x'));

    expect(lines).toEqual([
      'Auto-populate after bout m-1 failed: TypeError',
      'Auto-populate after bout m-1: no notice service, so nobody was told',
    ]);
  });
});
