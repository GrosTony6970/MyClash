import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { recordNotHere, type NotHereChoice } from './fighter-not-here';

vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));
const t = createTranslator(getMessages('en'));
const ANA = { kind: 'registration', body: { forfeitingRegistrationId: 'reg-ana' } } as const;
const LYON = { kind: 'team', body: { forfeitingTeamId: 'team-lyon' } } as const;
const BOUT = { id: 'm1', lice_id: 'l1', scheduled_at: '2027-06-21T10:00:00Z' };
const NEXT = { matchId: 'm2', scheduledAt: '2027-06-21T10:06:00Z' };
const ok = (data: unknown = {}) => ({ ok: true, data });
const refused = { ok: false, kind: 'http', status: 409, detail: 'No.' };

const answer = (...answers: unknown[]) => {
  for (const each of answers) vi.mocked(apiRequest).mockResolvedValueOnce(each as never);
};
const sent = () =>
  vi.mocked(apiRequest).mock.calls.map(([, path, init]) => [init?.method, path, init?.body]);
const record = (choice: NotHereChoice, side: typeof ANA | typeof LYON = ANA) =>
  recordNotHere({ choice, eventId: 'ev1', bout: BOUT, side, next: NEXT, tournamentId: 't1' }, t);

beforeEach(() => void vi.mocked(apiRequest).mockReset());

/** Ana is called to piste 2 and is not there (UX U5). */
describe('a Fighter who does not come', () => {
  it('later: the bout and the next one change places, in one save', async () => {
    answer(ok());
    await expect(record('later')).resolves.toEqual({ recorded: true, refusal: null });
    expect(sent()).toEqual([
      [
        'POST',
        '/api/v1/events/ev1/schedule/placements',
        {
          placements: [
            { matchId: 'm1', liceId: 'l1', scheduledAt: NEXT.scheduledAt },
            { matchId: 'm2', liceId: 'l1', scheduledAt: BOUT.scheduled_at },
          ],
        },
      ],
    ]);
  });

  it('forfeit: this bout alone, "did not come"', async () => {
    answer(ok({ can_continue: true }));
    await record('forfeit');
    expect(sent()).toEqual([
      [
        'POST',
        '/api/v1/matches/m1/forfeit',
        { forfeitingRegistrationId: 'reg-ana', reason: 'no_show', canContinue: true },
      ],
    ]);
  });

  it('out: the forfeit takes her out where its rule asks, and nothing more is sent', async () => {
    answer(ok({ can_continue: false }));
    await expect(record('out')).resolves.toEqual({ recorded: true, refusal: null });
    expect(sent()).toHaveLength(1);
    expect(sent()[0]![2]).toMatchObject({ canContinue: false });
  });

  it('out: the hand withdraws her where the forfeit let her go on (a bracket bout)', async () => {
    answer(ok({ can_continue: true }), ok());
    await record('out');
    expect(sent()[1]).toEqual([
      'PATCH',
      '/api/v1/registrations/reg-ana/status',
      { status: 'withdrawn' },
    ]);
  });

  it('out: a team is taken out by its own door, and asked nothing', async () => {
    answer(ok({ can_continue: null }), ok());
    await record('out', LYON);
    expect(sent()[0]![2]).toEqual({ forfeitingTeamId: 'team-lyon', reason: 'no_show' });
    expect(sent()[1]).toEqual([
      'PATCH',
      '/api/v1/tournaments/t1/teams/team-lyon/out',
      { outStatus: 'withdrawn', expected: null },
    ]);
  });

  it('says that she is still in when only the forfeit was taken', async () => {
    answer(ok({ can_continue: true }), refused);
    const said = await record('out');
    expect(said.recorded).toBe(true);
    expect(said.refusal).toContain('still in the tournament');
  });

  it.each(['later', 'forfeit', 'out'] as const)(
    '%s refused: nothing was written',
    async (choice) => {
      answer(refused);
      const said = await record(choice);
      expect(said.recorded).toBe(false);
      expect(said.refusal).toBeTruthy();
      expect(sent()).toHaveLength(1);
    },
  );
});
