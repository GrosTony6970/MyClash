/**
 * The note of a sign-out the server has not heard of: the browser had no network, and only the server's
 * answer takes the login out of it. `finishSignOut` (`sign-out.ts`) reads the note and ends that login.
 *
 * A cookie for each kind of login, that reaches as far as that login does. An account's serves the public app,
 * the organisers' app and the staff app: kept for one of them, the next person who opened another one was signed
 * in as the person who left. A guest's is of the public app's own host: an app that cannot see it must not
 * settle it. A PIN session is of the host the staff app was opened on, and that app alone asks for its note. The
 * note says when the person left, on this browser's clock, and names nobody.
 */
const NAMES = {
  account: 'mc_signed_out',
  guest: 'mc_guest_left',
  staff: 'mc_staff_left',
} as const;
export type LoginKind = keyof typeof NAMES;
/** What `/me` answers for. The staff app names its own two. */
const OF_A_PERSON: readonly LoginKind[] = ['account', 'guest'];
/** As long as a login can still be renewed. Safari keeps what a page writes 7 days at most. */
const KEPT_S = 30 * 24 * 3600;

export interface OwedSignOut {
  login: LoginKind;
  /** When the person left (ms). */
  at: number;
}

/**
 * The domains to try a cookie for, the widest last: `app.example.org`, `example.org`. None on `localhost`; on an
 * IP address the browser refuses each. There a cookie is of the host, whatever the port.
 */
function domains(): string[] {
  const labels = window.location.hostname.split('.');
  return labels.slice(0, -1).map((_, index) => labels.slice(index).join('.'));
}

function noted(login: LoginKind): OwedSignOut | null {
  const at = new RegExp(`(?:^|; )${NAMES[login]}=(\\d+)`).exec(document.cookie)?.[1];
  return at ? { login, at: Number(at) } : null;
}

/** The sign-out that is owed, or null: the first of `logins` that has one. */
export function owedSignOut(logins: readonly LoginKind[] = OF_A_PERSON): OwedSignOut | null {
  if (typeof document === 'undefined') return null;
  return logins.map(noted).find((owed) => owed !== null) ?? null;
}

function write(login: LoginKind, value: string, seconds: number, domain?: string): void {
  document.cookie = [
    `${NAMES[login]}=${value}`,
    'Path=/',
    `Max-Age=${seconds}`,
    'SameSite=Lax',
    ...(domain ? [`Domain=${domain}`] : []),
    ...(window.location.protocol === 'https:' ? ['Secure'] : []),
  ].join('; ');
}

/**
 * Notes that a sign-out is owed. An account's login is set, in production, for the domain the API answers under
 * (`app.`, `admin.`, `api.`), or, in a test stack, for the API's own host. A browser takes no cookie for a public
 * ending (`co.uk`, `asso.fr`) and does not say so: the widest domain is tried first, and each is read back.
 */
export function oweSignOut(apiUrl: string, { login, at }: OwedSignOut): void {
  if (typeof document === 'undefined') return;
  // The staff app asks its own host, with a relative address.
  const api = apiUrl ? new URL(apiUrl).hostname : window.location.hostname;
  const shared = domains().filter((domain) => api === domain || api.endsWith(`.${domain}`));
  for (const domain of login === 'account' ? [...shared.reverse(), undefined] : [undefined]) {
    write(login, String(at), KEPT_S, domain);
    if (noted(login)?.at === at) return;
  }
}

/**
 * No sign-out is owed any more: of that login, or of an account and of a guest, whose place a sign-in takes. Removed wherever an app of ours may
 * have written it: a note that stays would end a login, and load the page again, without end.
 */
export function settleSignOut(login?: LoginKind): void {
  if (typeof document === 'undefined') return;
  for (const one of login ? [login] : OF_A_PERSON)
    for (const domain of [undefined, ...domains()]) write(one, '', 0, domain);
}

let endings = 0;

/**
 * Counts `work`, a `finishSignOut`, for as long as it runs: at any other time a login is renewed as before, so a
 * note that stays never stops the pad's queue. Not covered: a renewal already on its way when `work` starts, or
 * asked by another tab, whose answer lands after the sign-out.
 */
export async function whileEnding<T>(work: () => Promise<T>): Promise<T> {
  endings += 1;
  try {
    return await work();
  } finally {
    endings -= 1;
  }
}

/** This page is ending the login that was left: nothing may renew it meanwhile. */
export const isEndingLogin = () => endings > 0 && owedSignOut() !== null;
