import { owedSignOut, settleSignOut } from '@myclash/api-client';
import { clearStoredPasses } from '../../lib/event-pass';
import { forgetKeptPages } from '../../lib/kept-pages';

/**
 * The copy of a person's schedule this phone keeps, so the page still shows it
 * in a hall with no signal (quick win F10; the personal space kept one already).
 *
 * It is one person's day, on a phone that may change hands. So it is REMOVED
 * when that person leaves: at sign-out, when an account is deleted, at "this is
 * not me", when a visitor picks a name or signs in, and when the server says it
 * knows nobody here. Nothing removed
 * it before: after a sign-out the next person saw the old schedule until their
 * own read landed.
 *
 * One copy per Event, under the key its page reads the Event by (the guest page
 * its address, the personal space its id).
 */
const PREFIX = 'myclash:schedule:';

export interface ScheduleCopy<T> {
  schedule: T;
  /** When the server gave it, on this phone's clock (ms). */
  fetchedAt: number;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** The phone's store, or none: on the server, and in a browser that blocks site data (it throws). */
function phoneStore(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function keptSchedule<T>(
  eventKey: string,
  store: Store | null = phoneStore(),
): ScheduleCopy<T> | null {
  try {
    const raw = store?.getItem(`${PREFIX}${eventKey}`);
    if (!raw) return null;
    const copy = JSON.parse(raw) as Partial<ScheduleCopy<T>> | null;
    return copy?.schedule && typeof copy.fetchedAt === 'number' ? (copy as ScheduleCopy<T>) : null;
  } catch {
    return null;
  }
}

export function keepSchedule<T>(
  eventKey: string,
  copy: ScheduleCopy<T>,
  store: Store | null = phoneStore(),
): void {
  try {
    store?.setItem(`${PREFIX}${eventKey}`, JSON.stringify(copy));
  } catch {
    // The store is full or refuses: the page works from the server alone.
  }
}

/** The Events whose schedule this phone holds, by the key each page keeps it under. */
export function heldScheduleKeys(store: Store | null = phoneStore()): string[] {
  try {
    const keys = Array.from({ length: store?.length ?? 0 }, (_, index) => store?.key(index) ?? '');
    return keys.flatMap((key) => {
      const event = key.startsWith(PREFIX) ? key.slice(PREFIX.length) : '';
      return event && keptSchedule(event, store) ? [event] : [];
    });
  } catch {
    return [];
  }
}

export function forgetSchedule(eventKey: string, store: Store | null = phoneStore()): void {
  try {
    store?.removeItem(`${PREFIX}${eventKey}`);
  } catch {
    // Nothing was kept.
  }
}

/** Written at each departure: the other tabs of this phone read it, and hear of it. */
const DEPARTED = 'myclash:departed';
/** The account this phone's things are of, once the server has named one. */
const WHOSE = 'myclash:whose';

let departures = 0;
const watching = new Set<() => void>();

/**
 * Changes each time a person leaves this phone, in this tab or in another one. A page notes it when it asks
 * for something of hers, and takes no answer once it moved: an answer that was out when she left would be
 * written back after `forgetSchedules` removed it. Read from the store, so it needs no event to land first.
 */
export function departureMark(store: Store | null = phoneStore()): string {
  try {
    return `${departures} ${store?.getItem(DEPARTED) ?? ''}`;
  } catch {
    return String(departures);
  }
}

/**
 * Calls `leave` when a person left this phone while the page was open: what is on its screen is hers. In
 * this tab, in another one, or while the page was put away and is shown again with Back.
 */
export function onDeparture(leave: () => void): () => void {
  let mark = departureMark();
  const look = () => {
    const now = departureMark();
    if (now === mark) return;
    mark = now;
    leave();
  };
  watching.add(look);
  window.addEventListener('storage', look);
  window.addEventListener('pageshow', look);
  return () => {
    watching.delete(look);
    window.removeEventListener('storage', look);
    window.removeEventListener('pageshow', look);
  };
}

/** What stays when a person leaves: the word of it, and how a TV screen is turned. */
const OF_THE_PHONE = [DEPARTED, 'myclash:display:mirror'];

/**
 * The ONE step for "the person on this phone is leaving, or is another one now": every kept page, every
 * stored pass and every `myclash:` key go: the schedules, the list of her Events, the account, which people
 * and groups she had open, when she read her messages. The privacy text (§9.1) says so: a new key goes too,
 * unless it is named above. A sign-out that is owed stays owed: `forgetSchedules` is the step of a sign-in.
 */
export function forgetKept(store: Store | null = phoneStore()): void {
  departures += 1;
  forgetKeptPages();
  try {
    if (store) {
      const keys = Array.from({ length: store.length }, (_, index) => store.key(index));
      for (const key of keys) {
        if (key?.startsWith('myclash:') && !OF_THE_PHONE.includes(key)) store.removeItem(key);
      }
      clearStoredPasses(store);
      // Never the same value twice, or the other tabs would hear nothing: each page counts from 0.
      store.setItem(DEPARTED, `${Date.now()} ${Math.random()}`);
    }
  } catch {
    // Nothing was kept.
  }
  for (const look of [...watching]) look();
}

/** `forgetKept`, and no sign-out is owed any more: an account has just signed in here, or is gone. */
export function forgetSchedules(store: Store | null = phoneStore()): void {
  settleSignOut();
  forgetKept(store);
}

/**
 * The server named the account signed in here. The login is shared with the organiser's app and the staff
 * app, and she may have left there, where this phone's things are not known: when it is another account
 * than the last one, that is a departure. Nobody signed in is not one: a login that ended reads the same.
 * Nor is a login whose sign-out is owed: a departure would settle it, and that login would live on.
 */
export function thisPhoneIsOf(account: string, store: Store | null = phoneStore()): void {
  if (owedSignOut() !== null) return;
  try {
    const before = store?.getItem(WHOSE) ?? null;
    if (before === account) return;
    if (before !== null) forgetSchedules(store);
    store?.setItem(WHOSE, account);
  } catch {
    // Nothing is kept on this phone.
  }
}
