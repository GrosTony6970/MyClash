/**
 * The note of a sign-out the server has not heard of: the browser had no network, and only the server's
 * answer takes the login out of it. `finishSignOut` (`sign-out.ts`) reads the note and ends that login.
 *
 * A cookie for each kind of login, that reaches as far as that login does. An account's serves the public app,
 * the organisers' app and the staff app: kept for one of them, the next person who opened another one was signed
 * in as the person who left. A guest's is of the public app's own host: an app that cannot see it must not
 * settle it. The note says when the person left, on this browser's clock, and names nobody.
 */
const NAMES = { account: 'mc_signed_out', guest: 'mc_guest_left' } as const;
export type LoginKind = keyof typeof NAMES;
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

/** The sign-out that is owed, or null: an account's first, then a guest's. */
export function owedSignOut(): OwedSignOut | null {
  if (typeof document === 'undefined') return null;
  return noted('account') ?? noted('guest');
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
  const api = new URL(apiUrl).hostname;
  const shared = domains().filter((domain) => api === domain || api.endsWith(`.${domain}`));
  for (const domain of login === 'account' ? [...shared.reverse(), undefined] : [undefined]) {
    write(login, String(at), KEPT_S, domain);
    if (noted(login)?.at === at) return;
  }
}

/**
 * No sign-out is owed any more: of that login, or of any, as a sign-in says. Removed wherever an app of ours may
 * have written it: a note that stays would end a login, and load the page again, without end.
 */
export function settleSignOut(login?: LoginKind): void {
  if (typeof document === 'undefined') return;
  for (const one of login ? [login] : (['account', 'guest'] as const))
    for (const domain of [undefined, ...domains()]) write(one, '', 0, domain);
}

let isEnding = false;

/**
 * `finishSignOut` has started in this page. The staff app never does: its queue renews a login as before. Not
 * covered: another tab, open and not looked at yet, whose renewal crosses the sign-out.
 */
export function startEnding(): void {
  isEnding = true;
}

/** This page is ending the login that was left: nothing may renew it meanwhile. */
export const isEndingLogin = () => isEnding && owedSignOut() !== null;
