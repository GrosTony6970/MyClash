export const ADMIN_READ_THROTTLE = {
  global: { limit: 600, ttl: 60_000 },
} as const;

/**
 * The ops agent's actions (restart, start, backup, renewal): a run makes one attempt per
 * component, so ten in ten minutes is room for an alert and a deploy run at once, and a stop
 * before a run that loops.
 */
export const AGENT_ACTION_THROTTLE = {
  global: { limit: 10, ttl: 600_000 },
} as const;

export const CATALOG_READ_THROTTLE = {
  global: { limit: 300, ttl: 60_000 },
} as const;

/**
 * The three endpoints the public match page refetches when its realtime channel
 * is down: `GET matches/:id`, `matches/:id/exchanges`, `matches/:id/penalties`.
 *
 * Sized for a VENUE, not for a browser. Every phone on the hall's wifi shares
 * one public IP, and `req.ip` is the real client address (Fastify trusts the
 * one proxy, trust-proxy.ts), so the whole room draws on ONE bucket. At the fallback's
 * fastest cadence that is 3 requests every 5s per spectator = 36/min: on the
 * global 120/min the fourth phone watching a live bout would start collecting
 * 429s. 600 puts the ceiling around sixteen, which is the difference between
 * "the scoreboard lags" and "the scoreboard stops for the room".
 *
 * Safe to raise because these are cheap indexed reads on already-public data —
 * the same reasoning as ADMIN_READ_THROTTLE, whose surfaces poll for the same
 * reason. Anything that WRITES stays on the global limit.
 */
export const PUBLIC_LIVE_READ_THROTTLE = {
  global: { limit: 600, ttl: 60_000 },
} as const;

export const AUTH_ACTION_THROTTLE = {
  global: { limit: 10, ttl: 3_600_000 },
} as const;

/**
 * Login attempts per hour per email address, shared across every email+password
 * login surface (see ThrottleByEmail).
 *
 * Complements AUTH_ACTION_THROTTLE rather than duplicating it: the per-IP limit
 * bounds one IP across all accounts, this bounds one account across all IPs.
 * Only the latter constrains distributed credential stuffing, where each source
 * IP stays comfortably under its own allowance.
 */
export const AUTH_EMAIL_THROTTLE = {
  limit: 10,
  ttl: 3_600_000,
} as const;

/**
 * Mails per hour per email address, shared by the doors that mail one (sign-up, the mail link;
 * see ThrottleMailByEmail, rulings 569, 570). Apart from AUTH_EMAIL_THROTTLE's bucket on purpose.
 */
export const AUTH_MAIL_THROTTLE = {
  limit: 10,
  ttl: 3_600_000,
} as const;

/**
 * Checks of a CURRENT password per hour per signed-in account, shared by the
 * password change and the account deletion (see ThrottleByAccount, operator
 * ruling 359). Somebody at an open session could guess the password there at
 * the global 120 a minute. Matched to the sign-in doors at 10 an hour.
 */
export const AUTH_ACCOUNT_THROTTLE = {
  limit: 10,
  ttl: 3_600_000,
} as const;

/**
 * Wrong staff PINs per hour per (event, username), across every staff login
 * surface (see ThrottleByStaffAccount). A good PIN does not count (operator, O3).
 *
 * The staff pad's login carries no @Throttle override, so before this its only
 * ceiling was the global 120/min ≈ 7,200 guesses an hour — enough to walk a
 * 6-digit PIN in under a week. The Traefik `-staff` fail2ban jail cuts that to
 * ~360/h, but only on the one router that carries it, and only for attackers
 * who exceed the app limit and start collecting 429s.
 *
 * Same shape and same reasoning as AUTH_EMAIL_THROTTLE: the per-IP limit bounds
 * one IP across all accounts, this bounds one account across all IPs. Matched
 * to it at 10/h deliberately — a referee who has fumbled ten PINs in an hour
 * needs the organizer, not another attempt.
 */
export const STAFF_PIN_THROTTLE = {
  limit: 10,
  ttl: 3_600_000,
} as const;

/**
 * Spar requests per hour per signed-in account (FightBook slice 1; see ThrottleFightBookAsk). A
 * fighter asking twenty people in an hour is already a lot; the per-pair rules (one waiting request,
 * no asking twice) are the database's.
 */
export const FIGHTBOOK_ASK_THROTTLE = {
  limit: 20,
  ttl: 3_600_000,
} as const;

/**
 * Open calls posted per hour per signed-in account (FightBook slice 5; see ThrottleFightBookCall).
 * The cap of 5 OPEN calls a day bounds what others see; this bounds the rows a post-then-close
 * loop can write.
 */
export const FIGHTBOOK_CALL_THROTTLE = {
  limit: 20,
  ttl: 3_600_000,
} as const;

/**
 * QR scans per hour per signed-in account (FightBook slice 5; see ThrottleFightBookScan). A scan
 * writes a spar request, as an ask does, in a bucket apart from the asks'.
 */
export const FIGHTBOOK_SCAN_THROTTLE = {
  limit: 20,
  ttl: 3_600_000,
} as const;

/**
 * QR codes minted per hour per signed-in account (FightBook slice 5, Decision 11; see
 * ThrottleFightBookQrMint). A screen re-minting every 4.5 minutes uses about thirteen.
 */
export const FIGHTBOOK_QR_MINT_THROTTLE = {
  limit: 60,
  ttl: 3_600_000,
} as const;

/**
 * Looks at one's own HEMA Ratings page per hour per signed-in account (see ThrottleHemaMedals). Each
 * one downloads the whole page from hemaratings.com, which is somebody else's server.
 */
export const HEMA_MEDALS_THROTTLE = {
  limit: 5,
  ttl: 3_600_000,
} as const;

/**
 * MCP requests per minute per signed-in account (see ThrottleMcp). The global 120 a minute, moved
 * from the address to the account: every person's Claude shares Anthropic's addresses.
 */
export const MCP_THROTTLE = {
  limit: 120,
  ttl: 60_000,
} as const;

/**
 * MCP requests with no login per minute per address (see ThrottleMcp). Each one only earns the
 * 401 challenge; Claude asks once, then signs in.
 */
export const MCP_ANON_THROTTLE = {
  limit: 60,
  ttl: 60_000,
} as const;

export const SIGNUP_ACTION_THROTTLE = {
  global: { limit: 5, ttl: 3_600_000 },
} as const;

/**
 * The doors a person at the venue goes through: sign up, choose a password from the mail, sign
 * in (password or mail link). Per network per hour.
 *
 * Sized for a HALL, like PUBLIC_LIVE_READ_THROTTLE: forty people at a seminar share the wifi's one
 * public address, and a Workshop walk-in needs an account (ruling 568). At 5 sign-ups an hour the
 * sixth was refused, and twenty refusals in ten minutes trip the edge ban for the whole venue
 * (rulings 569, 570). Every one of these doors that takes an address also carries a per-address
 * limit, so the high network number cannot guess one password faster (`ThrottleByEmail`, the
 * sign-in doors) nor flood one mailbox (`ThrottleMailByEmail`, sign-up and the mail link, a bucket
 * of their own); choose-password takes no address, and its one-use mailed code is its guard.
 * The club sign-up and the password reset stay on SIGNUP_ACTION_THROTTLE.
 */
export const VENUE_AUTH_THROTTLE = {
  global: { limit: 60, ttl: 3_600_000 },
} as const;
