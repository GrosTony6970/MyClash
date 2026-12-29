import type { ApiFailure } from './request';

/**
 * Turn a structured `apiRequest` failure into a sentence for the operator, or
 * `null` when there is nothing to say.
 *
 * ── Why it lives beside `apiRequest` and not in an app ──────────────────────
 * It switches on `ApiFailure`, and `ApiFailure` is declared one file away. A
 * new member on that union has to break this switch in the same package, in the
 * same commit — which is the whole reason the union is exhaustive and carries no
 * `default:`. It started in web-admin, where a second copy was one converted
 * web-public file away; `createApiClient` (four call sites) and `api-error.ts`
 * (one consumer) are what happens when a shared mapper is a suggestion.
 *
 * It still holds no strings. `t` is a parameter and stays one: hard rule 6 puts
 * every user-facing string in `en` and `fr`, and this package holds no
 * catalogue. What it names is KEYS, and `common.apiFailure.*` is in the shared
 * `common` namespace all three surfaces already compose. A plain function
 * rather than a hook, so it can be unit-tested — there is no @testing-library
 * in the repo and the app vitest configs map no `@/` alias, so a module
 * reaching for either would be untestable by construction.
 *
 * `null` is the aborted request: the caller's own doing — a navigation, an
 * unmount, a newer request — and it has no message. This used to be an
 * `Exclude<ApiFailure, { kind: 'aborted' }>` parameter, which read well and was
 * wrong: it forced `if (failure.kind !== 'aborted')` at every call site, and on
 * a request that passes no signal that guard is a branch which cannot fire.
 * CLAUDE.md is explicit that such a branch is the bug. One `null` here replaces
 * seven of them.
 *
 * ── 4xx: the server's reason wins, in English, and ALL of it ────────────────
 * A class-validator refusal names every field it rejected, but `detail` carries
 * only the first: `normalizeMessage` in the API's exception filter collapses
 * the array and `buildDetails` puts the rest under `details.validationErrors`.
 * Nothing read that until 2026-08-21, so an organiser who left four fields
 * wrong was told about one, fixed it, and was told about the next.
 *

 * For a failed 4xx the API's own `detail` IS the message. Reading it is the
 * reason api-error.ts was written: a backup failure used to report nothing more
 * useful than "Could not delete backups." while the server's reason sat unread
 * in the body.
 *
 * That reason is English — the API authors it at ~1,900 throw sites and has no
 * locale to author it in, since it does not depend on @myclash/i18n and is
 * never told the request's language. Ruled on 2026-08-20 and settled: a French
 * organiser reads English on a 4xx. The alternatives were costed and declined —
 * dropping `detail` re-creates the bug above, and translating at the API is
 * ~1,900 coded throws plus a key pair each. Do not re-open this by adding a
 * "translate the detail" branch here; the decision is the API's to revisit.
 *
 * The named exception, ruled on 2026-10-03 (ruling 234): the archived-Event
 * lock's refusal, by its `code`. It is not one throw site's reason: a global
 * guard answers it to every write of an archived Event that no ruling keeps
 * open, so nearly every screen of that Event in web-admin and web-public can
 * receive it, and an Event archives itself. A per-screen mapper (the shape of `correction-refusal.ts`) would need
 * a call at every one of them. The same guard's refusal on a COMPLETED Event
 * (`event_completed`, ruling 289) is said here for the same reason: fifteen
 * routes, on five screens. And the maintenance lockdown's 503 (`admin_lockdown`,
 * ruling 326): one interceptor answers it to a signed-in caller who is not
 * platform staff, on every route of the admin's own prefixes and on a save
 * under the Event and Tournament routes the other apps call too (ruling 327).
 * The sign-in doors answer the same code, and their screens say this same
 * sentence (ruling 328). And read-only mode's 503 (`read_only_mode`, ruling
 * 334): one interceptor answers it to a save of anybody but a super admin,
 * outside the sign-in, public and health addresses. And a file over its route's
 * limit (`file_too_large`, ruling 207): one reader (`read-upload.ts`) answers it
 * on all fourteen upload routes, with the limit it read under in
 * `details.maxBytes`, so the sentence can name the limit. And a refusal the
 * database made of the request's data (`database_refused`, rulings 1145 and
 * 1147): one helper (`databaseFailed`, the API's `common/database-failed.ts`)
 * answers it, with a fixed English sentence, wherever a database call fails on
 * a value or a constraint, so any screen can receive it. And a refusal the
 * file store made of a file (`storage_refused`): one helper (`storageFailed`,
 * the API's `common/storage-answer.ts`) answers it, with a fixed English
 * sentence, wherever the store refuses an uploaded image for what the file
 * is (its size, its type, a name already taken), on any upload screen. And a
 * refusal by an AI spending limit (`ai_budget_exceeded`, rulings 1172 and
 * 1173): one code for the key's, the organisation's and the platform's budgets
 * and the Event's cap, answered to every AI screen, with the limit in
 * `details.limit`, so the sentence names the limit. And the two refusals of a
 * Fighter's delete (`registration_in_forfeit`, `registration_has_bouts`, ruling
 * 1051): one forfeit read (`registration-forfeits.ts`) answers them to the
 * deletes that take a Fighter out (the plain one, "Unassign from" and the
 * person's delete from the Event), and the delete window words a refusal
 * through here. And the refusal of a bout on a busy piste (`piste_busy`): one check
 * (`MatchPlacementService`) answers it to every screen that places a bout, and only
 * the schedule board can name the two. And the refusal of anything placed outside the
 * hours of its day (`outside_day_hours`, ruling 1877): one check (the API's
 * `day-hours-guard.ts`) answers it to every screen that places a bout, a bar or a
 * Workshop session. These are the exception, not a pattern: each is answered by one
 * check to many screens or doors. Another coded refusal belongs in its own
 * screens' mapper.
 *
 * ── An intermediary is not a dead session ──────────────────────────────────
 * The API fills `detail` AND `code` on every problem+json body it sends, so a
 * 401 or 403 carrying neither did not come from the API. An edge proxy, a
 * fail2ban jail, a WAF or a captive portal answered for it — none of which
 * speaks problem+json, and all of which are transient.
 *
 * That case used to fall into the session string, which told the operator to
 * sign in again: wrong, and worse than silence, because it sends them to a
 * login screen that cannot clear it. `common.apiFailure.blocked` says to wait.
 *
 * ── 429: a class name is not a reason ───────────────────────────
 * The throttler is Nest's stock one (`throttler-options.ts` sets limits and
 * trackers, never a message), so a refused request carries the literal
 * "ThrottlerException: Too many requests". That is a 4xx, where `detail`
 * outranks the fallback — so before this branch existed, converting a screen
 * that already said "Trop de requêtes…" traded it for an English class name.
 *
 * It sits with `blocked` rather than with the 4xx rule above, and for the same
 * reason: both are transient refusals whose English is machine noise. Ours wins
 * outright, exactly as on a 401, and that is not the first instinct: letting a
 * caller's fallback win reads as the polite default until you look at what the
 * callers actually pass. All seven throttled sites pass the sentence for the
 * ACTION — "Action failed", "Could not create the account" — which says nothing
 * about waiting and nothing about why. A fallback-wins rule would have meant
 * this branch could never once produce its own string.
 *
 * ── 5xx: the screen's own sentence wins ─────────────────────────────────────
 * The exception filter scrubs every ≥500 body to the literal "Internal server
 * error" so no stack or connection string can reach a browser. It also fills
 * `detail` on EVERY problem+json body — so before 2026-08-20 that placeholder
 * outranked the localised sentence the call site passed, and `fallback` could
 * only ever be seen when the body was not JSON at all (an edge proxy's HTML
 * error page). A branch that almost cannot fire is the bug CLAUDE.md names.
 *
 * 503 is the exception, and the reason is structural rather than a guess:
 * `OperationalUnavailableException` is the filter's ONLY unscrubbed ≥500 path,
 * its message is authored for the operator, and it is always a 503. Stated
 * plainly because it is a client-side belief about the API — if a second
 * unscrubbed 5xx is ever added, or that one stops being a 503, this goes wrong
 * silently and the test named for it is what should catch it.
 */
/**
 * The failure's machine-readable code, or `null` when it has none.
 *
 * Two of the four `ApiFailure` members carry one, so a call site branching on a
 * code has to narrow first — and `failure.kind !== 'aborted' && failure.code`
 * is wrong, because `network` has no code either. Getting that narrowing right
 * once here beats getting it right at every screen that tells one refusal from
 * another.
 */
export function failureCode(failure: ApiFailure): string | null {
  return failure.kind === 'http' || failure.kind === 'unauthenticated' ? failure.code : null;
}

/**
 * The server's own sentence, or `null`. The same narrowing as `failureCode`,
 * for the reader that cannot use `failureMessage` — a React Server Component
 * has no translator on its side of the boundary, so it renders the API's
 * sentence beside a status line rather than a localised one.
 *
 * Prefer `failureMessage` anywhere a `t` is in reach: it also picks the right
 * string for a network failure, an abort and a scrubbed 5xx, which this does
 * not.
 */
export function failureDetail(failure: ApiFailure): string | null {
  return failure.kind === 'http' || failure.kind === 'unauthenticated' ? failure.detail : null;
}

/**
 * Is this the API's archived-Event refusal (`archivedEventRefusal`,
 * event-readonly.guard.ts)? Exported for the screen that gives a 403 its own
 * meaning: it asks here first, or an archived Event is read as that meaning.
 */
export function isArchivedEventRefusal(failure: ApiFailure): boolean {
  return failureCode(failure) === 'event_archived';
}

/**
 * Is this a 403 the API itself sent, a refusal of this caller? Not one an intermediary sent with
 * neither `detail` nor `code` — see "an intermediary is not a dead session" in the header. For the
 * screen that reads a refused read as "you may not" (the Tournament settings, ruling 101).
 */
export function isApiForbidden(failure: ApiFailure): boolean {
  return failure.kind === 'unauthenticated' && failure.status === 403 && fromTheApi(failure);
}

/** A 401 or 403 carrying either half of a problem+json body: the API sent it. */
function fromTheApi(failure: Extract<ApiFailure, { kind: 'unauthenticated' }>): boolean {
  return failure.detail !== null || failure.code !== null;
}

/** The sentence for a 401 or a 403. */
function refusedMessage(
  failure: Extract<ApiFailure, { kind: 'unauthenticated' }>,
  t: (key: string) => string,
): string {
  // Neither half of a problem+json body, so the API did not send this —
  // see "an intermediary is not a dead session" in the header.
  if (!fromTheApi(failure)) {
    return t('common.apiFailure.blocked');
  }
  // The Event lock's two refusals: the only coded ones said here — see the header.
  if (isArchivedEventRefusal(failure)) {
    return t('common.apiFailure.eventArchived');
  }
  // The same lock, on a COMPLETED Event (ruling 289): fifteen routes that
  // regenerate or delete the plan, behind buttons that stay live.
  if (failure.code === 'event_completed') {
    return t('common.apiFailure.eventCompleted');
  }
  // A 403 usually names the thing you may not do, and that beats our
  // sentence. A 401 does not: the server's word for it is "Unauthorized",
  // while ours says the session expired AND what to do about it.
  return failure.status === 403
    ? (failure.detail ?? t('common.apiFailure.unauthenticated'))
    : t('common.apiFailure.unauthenticated');
}

/** A translator; `values` fill the `{name}` slots of a sentence. Every app's `t` fits it. */
type Translate = (key: string, values?: Record<string, string>) => string;

const MIB = 1024 * 1024;

/**
 * A file over its route's limit, said with that limit in MB — see the header (ruling 207). Rounded
 * down: a limit clamped by `MULTIPART_MAX_BYTES` to 1.6 MB refuses a 1.7 MB file, which is not
 * "larger than the 2 MB limit".
 */
function fileTooLargeMessage(
  failure: Extract<ApiFailure, { kind: 'http' }>,
  t: Translate,
): string | null {
  const maxBytes = failure.details?.['maxBytes'];
  if (failure.code !== 'file_too_large' || typeof maxBytes !== 'number') return null;
  return t('common.apiFailure.fileTooLarge', { mb: String(Math.floor(maxBytes / MIB)) });
}

/** A refusal one check answers to many screens, said by its code over `detail` — see the header. */
function codedRefusalMessage(
  failure: Extract<ApiFailure, { kind: 'http' }>,
  t: Translate,
): string | null {
  // The maintenance lockdown, by its code — see the header (ruling 326).
  if (failure.code === 'admin_lockdown') {
    return t('common.apiFailure.adminLockdown');
  }
  // Read-only mode, by its code: every save on every screen (ruling 334).
  if (failure.code === 'read_only_mode') {
    return t('common.apiFailure.readOnlyMode');
  }
  // The database refused this request's data, by its code — see the header (ruling 1147).
  if (failure.code === 'database_refused') {
    return t('common.apiFailure.databaseRefused');
  }
  // A move of a bout that has started: the schedule board, the referee board, any door that places.
  if (failure.code === 'bout_started') {
    return t('common.apiFailure.boutStarted');
  }
  // A busy piste, on a screen that cannot name the two bouts; the schedule board names them.
  if (failure.code === 'piste_busy') {
    return t('common.apiFailure.pisteBusy');
  }
  // Outside the hours of its day, on any screen that places something — see the header.
  if (failure.code === 'outside_day_hours') {
    return outsideDayHoursMessage(failure.details, t);
  }
  // The file store refused this file, by its code — see the header.
  if (failure.code === 'storage_refused') {
    return t('common.apiFailure.storageRefused');
  }
  // An AI spending limit refused the call, by its code, said by which limit (rulings 1172, 1173).
  if (failure.code === 'ai_budget_exceeded') {
    return aiBudgetMessage(failure.details?.['limit'], t);
  }
  // A Fighter's delete refused by a forfeit or a bout that names her, by its code (ruling 1051).
  if (failure.code === 'registration_in_forfeit') {
    return t('common.apiFailure.registrationInForfeit');
  }
  if (failure.code === 'registration_has_bouts') {
    return t('common.apiFailure.registrationHasBouts');
  }
  return null;
}

/** The hours of that day and the time asked for; `null` when they do not read, which keeps `detail`. */
function outsideDayHoursMessage(
  details: Record<string, unknown> | null,
  t: Translate,
): string | null {
  const { hours, from, to } = details ?? {};
  const { start, end } = (hours ?? {}) as { start?: unknown; end?: unknown };
  const values = { start, end, from, to };
  if (Object.values(values).some((value) => typeof value !== 'string')) return null;
  return t('common.apiFailure.outsideDayHours', values as Record<string, string>);
}

/** One sentence per limit, whole literal keys (the i18n sweep reads them as text). */
const AI_BUDGET_KEYS = new Map<unknown, string>([
  ['key', 'common.apiFailure.aiBudgetExceeded.key'],
  ['organization', 'common.apiFailure.aiBudgetExceeded.organization'],
  ['platform', 'common.apiFailure.aiBudgetExceeded.platform'],
  ['event', 'common.apiFailure.aiBudgetExceeded.event'],
]);

/** The limit's sentence; `null` for a limit this client does not know, which keeps `detail`. */
function aiBudgetMessage(limit: unknown, t: Translate): string | null {
  const key = AI_BUDGET_KEYS.get(limit);
  return key ? t(key) : null;
}

export function failureMessage(
  failure: ApiFailure,
  t: Translate,
  /**
   * Already translated. A screen that can say "Could not save the backup
   * schedule." should; `common.error` is for the one that has nothing better.
   * On a 4xx it does NOT override `detail` — the server's reason beats a guess,
   * which is the whole argument for reading the body at all. On a scrubbed 5xx
   * it does, because there the "reason" is a placeholder that says less.
   */
  fallback?: string,
): string | null {
  switch (failure.kind) {
    case 'aborted':
      return null;
    case 'network':
      return t('common.apiFailure.network');
    case 'unauthenticated':
      return refusedMessage(failure, t);
    case 'http':
      // A class name is not a reason, and neither is "Action failed" — see the
      // header. Ours wins outright, as it does on a 401.
      if (failure.status === 429) {
        return t('common.apiFailure.tooManyRequests');
      }
      // A scrubbed 5xx carries a placeholder, not a reason. 503 is the one
      // ≥500 the filter lets through with real words — see the header.
      if (failure.status >= 500 && failure.status !== 503) {
        return fallback ?? t('common.error');
      }
      // A refusal one check answers to many screens, by its code. Then every
      // rejected field, ahead of `detail`, which is only the first of them.
      // Deliberately not guarded on length: with one entry the join IS
      // `detail`, so a `length > 1` test would be a branch whose two arms
      // cannot be told apart.
      return (
        codedRefusalMessage(failure, t) ??
        failure.validationErrors?.join(VALIDATION_SEPARATOR) ??
        fileTooLargeMessage(failure, t) ??
        failure.detail ??
        fallback ??
        t('common.error')
      );
  }
}

/**
 * Between rejected fields. Each entry is a whole sentence ("email must be an
 * email"), so a comma reads as though the list were one clause; the middle dot
 * keeps them separate at a glance and needs no translation.
 */
const VALIDATION_SEPARATOR = ' · ';
