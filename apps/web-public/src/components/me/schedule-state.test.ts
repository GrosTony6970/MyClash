import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  departureMark,
  forgetSchedule,
  forgetSchedules,
  keepSchedule,
  keptSchedule,
  thisPhoneIsOf,
  type ScheduleCopy,
} from './schedule-copy';
import {
  copyAfterRead,
  SCHEDULE_LOADING,
  scheduleAfterRead,
  scheduleFromCopy,
} from './schedule-state';

/**
 * The schedule says how old it is, and survives a hall with no signal (quick
 * win F10; operator ruling 2026-10-13: the phone keeps a copy, and the copy
 * leaves with its person).
 */
const AT_14_02 = 1_800_000_000_000;
const LATER = AT_14_02 + 60_000;
const paul = { personId: 'paul' };
const copyOfPaul: ScheduleCopy<typeof paul> = { schedule: paul, fetchedAt: AT_14_02 };

describe('what the page shows after an answer', () => {
  const fromCopy = scheduleFromCopy(copyOfPaul);

  it('before any answer: the copy at once, with its own time; with none, loading', () => {
    expect(fromCopy).toEqual({
      state: 'shown',
      schedule: paul,
      updatedAt: AT_14_02,
      offline: false,
    });
    expect(scheduleFromCopy(null)).toBe(SCHEDULE_LOADING);
  });

  it('a schedule from the server is shown, timed now', () => {
    const fresh = { personId: 'paul', bouts: 2 };
    expect(scheduleAfterRead(fromCopy, { kind: 'data', data: fresh }, LATER)).toEqual({
      state: 'shown',
      schedule: fresh,
      updatedAt: LATER,
      offline: false,
    });
  });

  it('a failed read keeps what is on screen, with its OLD time, and says offline', () => {
    expect(scheduleAfterRead(fromCopy, { kind: 'failed' }, LATER)).toEqual({
      state: 'shown',
      schedule: paul,
      updatedAt: AT_14_02,
      offline: true,
    });
  });

  it('a failed read with nothing on screen is "failed": the page offers Retry', () => {
    expect(scheduleAfterRead(SCHEDULE_LOADING, { kind: 'failed' }, LATER).state).toBe('failed');
  });

  it('a 401 shows NO schedule, whatever was on screen', () => {
    expect(scheduleAfterRead(fromCopy, { kind: 'signedOut' }, LATER)).toEqual({
      state: 'signedOut',
      schedule: null,
      updatedAt: null,
      offline: false,
    });
  });

  it('a failed read after a 401 keeps the doors: the page does not turn to "could not load"', () => {
    const doors = scheduleAfterRead(fromCopy, { kind: 'signedOut' }, LATER);
    expect(scheduleAfterRead(doors, { kind: 'failed' }, LATER)).toEqual(doors);
  });

  it('a 404 shows NO schedule, whatever was on screen, and a later failure does not unsay it', () => {
    // A test Event hidden from its guest (ruling 2026-10-16): the phone's copy is not shown either.
    const gone = scheduleAfterRead(fromCopy, { kind: 'notFound' }, LATER);
    expect(gone).toEqual({ state: 'notFound', schedule: null, updatedAt: null, offline: false });
    expect(scheduleAfterRead(gone, { kind: 'failed' }, LATER)).toEqual(gone);
  });

  it('a read that lands after a failure is no longer offline', () => {
    const offline = scheduleAfterRead(fromCopy, { kind: 'failed' }, LATER);
    expect(scheduleAfterRead(offline, { kind: 'data', data: paul }, LATER).offline).toBe(false);
  });
});

describe('what an answer does to the copy on the phone', () => {
  it('a schedule is written with its time; a 401 or a 404 removes the copy; a failure leaves it', () => {
    expect(copyAfterRead({ kind: 'data', data: paul }, LATER)).toEqual({
      write: { schedule: paul, fetchedAt: LATER },
    });
    expect(copyAfterRead({ kind: 'signedOut' }, LATER)).toBe('forget');
    expect(copyAfterRead({ kind: 'notFound' }, LATER)).toBe('forget');
    expect(copyAfterRead({ kind: 'failed' }, LATER)).toBe('leave');
  });
});

function fakeStore(seed: Record<string, string> = {}) {
  const held = new Map(Object.entries(seed));
  return {
    held,
    get length() {
      return held.size;
    },
    key: (index: number) => [...held.keys()][index] ?? null,
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  };
}

describe('the copy', () => {
  it('is kept and read back per Event', () => {
    const store = fakeStore();
    keepSchedule('open-de-lyon', copyOfPaul, store);
    expect(keptSchedule('open-de-lyon', store)).toEqual(copyOfPaul);
    expect(keptSchedule('another-event', store)).toBeNull();
  });

  it('a broken or half-written copy reads as none', () => {
    const store = fakeStore({
      'myclash:schedule:a': '{not json',
      'myclash:schedule:b': JSON.stringify({ schedule: paul }),
      'myclash:schedule:c': 'null',
    });
    for (const key of ['a', 'b', 'c']) expect(keptSchedule(key, store)).toBeNull();
  });

  it('forgetting one Event leaves the others; forgetting all takes the passes too, and nothing else', () => {
    const store = fakeStore({ mc_theme: 'dark' });
    keepSchedule('a', copyOfPaul, store);
    keepSchedule('b', copyOfPaul, store);
    forgetSchedule('a', store);
    expect([...store.held.keys()]).toEqual(['mc_theme', 'myclash:schedule:b']);
    keepSchedule('a', copyOfPaul, store);
    store.setItem('mc_event_pass:a', '{"token":"t"}');
    store.setItem('mc_event_pass:b', '{"token":"t"}');
    forgetSchedules(store);
    expect([...store.held.keys()]).toEqual(['mc_theme', 'myclash:departed']);
  });

  it('forgetting all takes every trace of the person: who and what she had open, what she read', () => {
    const store = fakeStore({
      'myclash:my-events': '[]',
      'myclash:whose': 'anna',
      'myclash:member-open:marc': '1',
      'myclash:group-open:g': '1',
      'myclash:following-group-open:g': '0',
      'myclash:notifications:lastSeenAt': '1',
      'myclash:a-key-of-tomorrow': 'x',
      'myclash:display:mirror': '1',
    });
    forgetSchedules(store);
    expect([...store.held.keys()].sort()).toEqual(['myclash:departed', 'myclash:display:mirror']);
  });

  it('a departure is said to the other tabs each time, each from a page of its own', async () => {
    const store = fakeStore();
    const said: unknown[] = [];
    vi.useFakeTimers();
    for (let page = 0; page < 3; page += 1) {
      vi.resetModules();
      (await import('./schedule-copy')).forgetSchedules(store);
      said.push(store.held.get('myclash:departed'));
    }
    vi.useRealTimers();
    // The clock did not move between them, and each page counts from its start.
    expect(new Set(said).size).toBe(3);
    expect(said).not.toContain(undefined);
  });

  it('another account than the last one is a departure; the same one, or the first, is not', () => {
    const store = fakeStore();
    const held = () => keptSchedule('a', store) !== null;
    keepSchedule('a', copyOfPaul, store);
    thisPhoneIsOf('anna', store);
    thisPhoneIsOf('anna', store);
    expect(held()).toBe(true);
    thisPhoneIsOf('ben', store);
    expect(held()).toBe(false);
    // Ben is known now, and what he keeps stays.
    keepSchedule('a', copyOfPaul, store);
    thisPhoneIsOf('ben', store);
    expect(held()).toBe(true);
    // After a sign-out nobody is: the next account is the first one.
    forgetSchedules(store);
    keepSchedule('a', copyOfPaul, store);
    thisPhoneIsOf('carl', store);
    expect(held()).toBe(true);
    expect(() => thisPhoneIsOf('x', null)).not.toThrow();
  });

  it('an account on the phone of a guest is a departure', () => {
    const store = fakeStore();
    forgetSchedules(store);
    thisPhoneIsOf('guest', store);
    keepSchedule('a', copyOfPaul, store);
    thisPhoneIsOf('ben', store);
    expect(keptSchedule('a', store)).toBeNull();
  });

  it('works with no store at all, and with one that throws', () => {
    expect(keptSchedule('a', null)).toBeNull();
    keepSchedule('a', copyOfPaul, null);
    forgetSchedules(null);
    const broken = {
      length: 1,
      key: () => {
        throw new Error('blocked');
      },
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(keptSchedule('a', broken)).toBeNull();
    expect(() => keepSchedule('a', copyOfPaul, broken)).not.toThrow();
    expect(() => forgetSchedule('a', broken)).not.toThrow();
    expect(() => forgetSchedules(broken)).not.toThrow();
  });
});

/** The doors, read as text. */
describe('the copy leaves the phone with its person', () => {
  const WP = join(__dirname, '..', '..', '..');
  const read = (...path: string[]) => readFileSync(join(WP, ...path), 'utf8');

  it('at sign-out, after the login ended and before the page changes', () => {
    const doors = read('src', 'lib', 'phone-alerts.ts');
    expect(doors).toContain("await leaveLogin(apiUrl, 'account', to, forgetKept);");
    expect(doors).toContain("return leaveLogin(apiUrl, 'guest', to, forgetKept);");
    expect(read('..', '..', 'packages', 'api-client', 'src', 'sign-out.ts')).toMatch(
      /await Promise\.race\(\[over, [^\n]+\n\s+forget\(\);[\s\S]+?window\.location\.assign\(to\);/,
    );
  });

  it('when an account is deleted, before the page changes', () => {
    expect(read('src', 'lib', 'phone-alerts.ts')).toMatch(
      /if \(held\) await forget\(held\);\s+forgetSchedules\(\);\s+window\.location\.replace\(to\);/,
    );
  });

  it('when somebody signs in with a password, or with Google', () => {
    expect(read('app', 'login', 'page.tsx')).toMatch(
      /if \(code === 'ok'\) \{\s+(\/\/[^\n]*\s+)*forgetSchedules\(\);\s+router\.replace\(landing\);/,
    );
    expect(read('app', 'auth', 'oauth', 'callback', 'page.tsx')).toMatch(
      /throw new ServerRejectedError\([^)]*\);\s+\}\s+(\/\/[^\n]*\s+)*forgetSchedules\(\);\s+let result/,
    );
  });

  it('when a mailed link chooses a password, saved or not', () => {
    expect(read('app', 'auth', 'choose-password', 'page.tsx')).toMatch(
      /result\.kind === 'signed-in' \|\| result\.kind === 'not-saved' \|\| result\.kind === 'unknown'\) \{\s+(\/\/[^\n]*\s+)*forgetSchedules\(\);/,
    );
  });

  it('when the header hears of another account', () => {
    expect(read('app', '_components', 'SiteHeader.tsx')).toContain(
      'if (account) thisPhoneIsOf(account);',
    );
  });

  it('when a new password signs somebody in', () => {
    expect(read('app', 'reset-password', 'page.tsx')).toMatch(
      /forgetSchedules\(\);\s+router\.replace\('\/me\?password_reset=1'\);/,
    );
  });

  it('and a read that was out when she left writes nothing back', () => {
    const store = fakeStore({});
    const before = departureMark(store);
    forgetSchedules(store);
    const after = departureMark(store);
    expect(after).not.toBe(before);
    // One Event's copy ended by a 401 is not a person leaving the phone.
    forgetSchedule('a', store);
    expect(departureMark(store)).toBe(after);
    // Another tab's departure is read from the store: no event has to land first.
    store.held.set('myclash:departed', 'in another tab');
    expect(departureMark(store)).not.toBe(after);

    expect(read('src', 'components', 'me', 'use-my-schedule.ts')).toMatch(
      /const since = departureMark\(\);[\s\S]+?\(answer\) => \{\s+(\/\/[^\n]*\s+)*if \(departureMark\(\) !== since\) return;/,
    );
  });

  it('at "this is not me" on the guest schedule', () => {
    expect(read('app', 'e', '[eventSlug]', 'my-schedule', 'page.tsx')).toMatch(
      /endGuestSession\(apiUrl, `\/e\/\$\{eventSlug\}\/home`\)/,
    );
  });

  it('when a visitor picks a name', () => {
    expect(read('app', 'e', '[eventSlug]', 'people', '[personId]', 'page.tsx')).toMatch(
      /if \(result\.ok\) \{\s+(\/\/[^\n]*\s+)*forgetKept\(\);\s+(\/\/[^\n]*\s+)*settleSignOut\('guest'\);\s+(\/\/[^\n]*\s+)*thisPhoneIsOf\('guest'\);\s+(\/\/[^\n]*\s+)*window\.location\.assign/,
    );
  });

  it('and the reader is the one both pages use', () => {
    const hook = read('src', 'components', 'me', 'use-my-schedule.ts');
    expect(hook).toContain("if (kept === 'forget') forgetSchedule(eventKey);");
    expect(hook).toContain('readMySchedule<T>(apiUrl, eventKey, signal)');
    expect(read('app', 'e', '[eventSlug]', 'my-schedule', 'page.tsx')).toContain(
      'const mine = useMySchedule<PersonSchedule>(eventSlug);',
    );
    expect(read('src', 'components', 'me', 'hooks.ts')).not.toContain('my-schedule');
  });
});
