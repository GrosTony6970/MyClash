import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { changeWhileLocked } from './change-while-locked';

vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));
const t = createTranslator(getMessages('en'));
const order: string[] = [];
const answers: Record<string, unknown> = {};
const TAKEN = { assigned: true, refusal: null } as const;
const REFUSED = { assigned: false, refusal: 'Zoé fights then.' } as const;
const change = (answer: typeof TAKEN | typeof REFUSED) =>
  changeWhileLocked('ev1', async () => (order.push('change'), answer), t);

beforeEach(() => {
  order.length = 0;
  Object.assign(answers, {
    unlock: { ok: true, data: {} },
    lock: { ok: true, data: { notTold: 0 } },
  });
  vi.mocked(apiRequest).mockImplementation(async (_url, path, init) => {
    const door = String(path).includes('/unlock-') ? 'unlock' : 'lock';
    order.push(door);
    // Nothing is confirmed in the organiser's name.
    if (door === 'lock') expect(init?.body).toEqual({});
    return answers[door] as never;
  });
});

/** A referee twists an ankle at 11:00 and the crews are locked (UX U4). */
describe('a change of a crew while the referees are locked', () => {
  it('unlocks, changes, and locks again', async () => {
    await expect(change(TAKEN)).resolves.toEqual({ answer: TAKEN, lockNote: null });
    expect(order).toEqual(['unlock', 'change', 'lock']);
  });

  it('locks again when the change is refused', async () => {
    await expect(change(REFUSED)).resolves.toEqual({ answer: REFUSED, lockNote: null });
    expect(order).toEqual(['unlock', 'change', 'lock']);
  });

  it('changes nothing when it cannot unlock', async () => {
    answers['unlock'] = { ok: false, kind: 'http', status: 403, detail: 'No.' };
    const { answer } = await change(TAKEN);
    expect(answer.assigned).toBe(false);
    expect(answer.refusal).toBeTruthy();
    expect(order).toEqual(['unlock']);
  });

  it('says so when the lock is refused, and when somebody was not told', async () => {
    answers['lock'] = { ok: false, kind: 'http', status: 409, detail: 'No.' };
    expect((await change(TAKEN)).lockNote).toContain('now unlocked');
    answers['lock'] = { ok: true, data: { notTold: 2 } };
    expect((await change(TAKEN)).lockNote).toBe('2 referee(s) could not be told.');
  });
});
