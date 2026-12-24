import type { ThrottlerModuleOptions } from '@nestjs/throttler';
import {
  AUTH_ACCOUNT_THROTTLER,
  authAccountTracker,
  skipAuthAccountThrottle,
} from './throttle-by-account';
import {
  AUTH_EMAIL_THROTTLER,
  AUTH_MAIL_THROTTLER,
  authEmailTracker,
  skipAuthEmailThrottle,
  skipAuthMailThrottle,
} from './throttle-by-email';
import { FIGHTBOOK_ASK_THROTTLER, skipFightBookAskThrottle } from './throttle-fightbook-ask';
import { FIGHTBOOK_CALL_THROTTLER, skipFightBookCallThrottle } from './throttle-fightbook-call';
import {
  FIGHTBOOK_QR_MINT_THROTTLER,
  skipFightBookQrMintThrottle,
} from './throttle-fightbook-qr-mint';
import { FIGHTBOOK_SCAN_THROTTLER, skipFightBookScanThrottle } from './throttle-fightbook-scan';
import { HEMA_MEDALS_THROTTLER, skipHemaMedalsThrottle } from './throttle-hema-medals';
import {
  MCP_ANON_THROTTLER,
  MCP_THROTTLER,
  skipMcpAnonThrottle,
  skipMcpThrottle,
} from './throttle-mcp';
import {
  AUTH_ACCOUNT_THROTTLE,
  AUTH_EMAIL_THROTTLE,
  AUTH_MAIL_THROTTLE,
  FIGHTBOOK_ASK_THROTTLE,
  FIGHTBOOK_CALL_THROTTLE,
  FIGHTBOOK_QR_MINT_THROTTLE,
  FIGHTBOOK_SCAN_THROTTLE,
  HEMA_MEDALS_THROTTLE,
  MCP_ANON_THROTTLE,
  MCP_THROTTLE,
} from './throttle-profiles';
import { skipGlobalThrottle } from './throttle-own-servers';
import { isThrottleWhitelisted } from './throttle-whitelist';

/**
 * The app's rate-limiting configuration, consumed by AppModule via
 * `ThrottlerModule.forRoot(throttlerOptions)`.
 *
 * `global`     — 120 req/min per client IP. Heavy read-only admin/catalog routes
 *                and sensitive auth actions override it per route with @Throttle
 *                (see throttle-profiles). The reads our own servers make to draw a page are
 *                not counted (throttle-own-servers).
 * `auth-email` — login attempts per hour per email address, on routes marked
 *                @ThrottleByEmail. The per-IP limit bounds one IP across all
 *                accounts; this bounds one account across all IPs, which is the
 *                only thing that constrains distributed credential stuffing.
 * `auth-mail`  — mails per hour per email address, on the doors that mail one
 *                (sign-up, the mail link; @ThrottleMailByEmail). Its own bucket,
 *                so a stranger mailing Bob cannot use up Bob's sign-in tries.
 * `fightbook-ask` — spar requests per hour per signed-in account, on routes marked
 *                @ThrottleFightBookAsk; keyed as auth-account is, in its own bucket.
 * `fightbook-call` — open calls posted per hour per signed-in account, on routes marked
 *                @ThrottleFightBookCall; keyed as fightbook-ask is, in a bucket apart from it.
 * `fightbook-scan` — QR scans per hour per signed-in account, on routes marked
 *                @ThrottleFightBookScan; keyed as fightbook-ask is, in a bucket apart from it.
 * `fightbook-qr-mint` — QR codes minted per hour per signed-in account, on routes
 *                marked @ThrottleFightBookQrMint; keyed as fightbook-ask is, in its own bucket.
 * `hema-medals` — looks at one's own HEMA Ratings page per hour per signed-in account, on
 *                routes marked @ThrottleHemaMedals; keyed as fightbook-ask is, in its own bucket.
 * `mcp`        — MCP requests per minute per signed-in account, on the MCP door
 *                (@ThrottleMcp, which `McpDoor` puts on its class); keyed as fightbook-ask
 *                is, in its own bucket. The door skips `global`: Claude calls from few IPs.
 * `mcp-anon`   — MCP requests with NO login per minute per IP, on the same marked routes;
 *                a request with a login is never counted here.
 * `auth-account` — checks of a current password per hour per signed-in account,
 *                on routes marked @ThrottleByAccount (ruling 359). Keyed on the
 *                account of the request's login, never on `req.ip`.
 *
 * The staff pad's PIN sign-in is not a throttler: a throttler counts a request
 * before its handler, and only a WRONG PIN may count there (operator, O3).
 * `@ThrottleByStaffAccount` is an interceptor (throttle-by-staff-account.ts).
 *
 * IPs in THROTTLE_IP_WHITELIST skip every throttler above. The `global` limit keys off
 * `req.ip`, which is only meaningful because the Fastify adapter trusts the
 * one local proxy (trust-proxy.ts); without it every client behind Traefik
 * shares one bucket.
 *
 * Extracted from AppModule so the wiring is testable without booting the whole
 * app graph (see throttler-options.test.ts).
 */
export const throttlerOptions: ThrottlerModuleOptions = {
  throttlers: [
    {
      name: 'global',
      ttl: 60_000, // 1 minute window
      limit: 120,
      skipIf: skipGlobalThrottle,
    },
    {
      name: AUTH_EMAIL_THROTTLER,
      ttl: AUTH_EMAIL_THROTTLE.ttl,
      limit: AUTH_EMAIL_THROTTLE.limit,
      getTracker: authEmailTracker,
      // One bucket per address across every login route: the default key
      // generator mixes in the handler name, which would hand the same address a
      // fresh allowance on each surface.
      generateKey: (_context, tracker) => `${AUTH_EMAIL_THROTTLER}:${tracker}`,
      skipIf: skipAuthEmailThrottle,
    },
    {
      name: AUTH_MAIL_THROTTLER,
      ttl: AUTH_MAIL_THROTTLE.ttl,
      limit: AUTH_MAIL_THROTTLE.limit,
      getTracker: authEmailTracker,
      // One bucket per address across the mailing doors, apart from the sign-in one.
      generateKey: (_context, tracker) => `${AUTH_MAIL_THROTTLER}:${tracker}`,
      skipIf: skipAuthMailThrottle,
    },
    {
      name: AUTH_ACCOUNT_THROTTLER,
      ttl: AUTH_ACCOUNT_THROTTLE.ttl,
      limit: AUTH_ACCOUNT_THROTTLE.limit,
      getTracker: authAccountTracker,
      // One bucket per account across both doors, as for auth-email above.
      generateKey: (_context, tracker) => `${AUTH_ACCOUNT_THROTTLER}:${tracker}`,
      skipIf: skipAuthAccountThrottle,
    },
    {
      name: FIGHTBOOK_ASK_THROTTLER,
      ttl: FIGHTBOOK_ASK_THROTTLE.ttl,
      limit: FIGHTBOOK_ASK_THROTTLE.limit,
      // The account, hashed, as for auth-account; its own bucket by name.
      getTracker: authAccountTracker,
      generateKey: (_context, tracker) => `${FIGHTBOOK_ASK_THROTTLER}:${tracker}`,
      skipIf: skipFightBookAskThrottle,
    },
    {
      name: FIGHTBOOK_CALL_THROTTLER,
      ttl: FIGHTBOOK_CALL_THROTTLE.ttl,
      limit: FIGHTBOOK_CALL_THROTTLE.limit,
      // The account, hashed, as for fightbook-ask; its own bucket by name, apart from the asks.
      getTracker: authAccountTracker,
      generateKey: (_context, tracker) => `${FIGHTBOOK_CALL_THROTTLER}:${tracker}`,
      skipIf: skipFightBookCallThrottle,
    },
    {
      name: FIGHTBOOK_SCAN_THROTTLER,
      ttl: FIGHTBOOK_SCAN_THROTTLE.ttl,
      limit: FIGHTBOOK_SCAN_THROTTLE.limit,
      // The account, hashed, as for fightbook-ask; its own bucket by name, apart from the asks.
      getTracker: authAccountTracker,
      generateKey: (_context, tracker) => `${FIGHTBOOK_SCAN_THROTTLER}:${tracker}`,
      skipIf: skipFightBookScanThrottle,
    },
    {
      name: FIGHTBOOK_QR_MINT_THROTTLER,
      ttl: FIGHTBOOK_QR_MINT_THROTTLE.ttl,
      limit: FIGHTBOOK_QR_MINT_THROTTLE.limit,
      // The account, hashed, as for fightbook-ask; its own bucket by name.
      getTracker: authAccountTracker,
      generateKey: (_context, tracker) => `${FIGHTBOOK_QR_MINT_THROTTLER}:${tracker}`,
      skipIf: skipFightBookQrMintThrottle,
    },
    {
      name: HEMA_MEDALS_THROTTLER,
      ttl: HEMA_MEDALS_THROTTLE.ttl,
      limit: HEMA_MEDALS_THROTTLE.limit,
      // The account, hashed, as for fightbook-ask; its own bucket by name.
      getTracker: authAccountTracker,
      generateKey: (_context, tracker) => `${HEMA_MEDALS_THROTTLER}:${tracker}`,
      skipIf: skipHemaMedalsThrottle,
    },
    {
      name: MCP_THROTTLER,
      ttl: MCP_THROTTLE.ttl,
      limit: MCP_THROTTLE.limit,
      // The account, hashed, as for fightbook-ask; its own bucket by name.
      getTracker: authAccountTracker,
      generateKey: (_context, tracker) => `${MCP_THROTTLER}:${tracker}`,
      skipIf: skipMcpThrottle,
    },
    {
      name: MCP_ANON_THROTTLER,
      ttl: MCP_ANON_THROTTLE.ttl,
      limit: MCP_ANON_THROTTLE.limit,
      // The default tracker, `req.ip`; one bucket per address across the door's routes.
      generateKey: (_context, tracker) => `${MCP_ANON_THROTTLER}:${tracker}`,
      skipIf: skipMcpAnonThrottle,
    },
  ],
  skipIf: isThrottleWhitelisted,
};
