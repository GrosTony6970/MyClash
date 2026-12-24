# Observability Review

Status: Pass with known issues
Phase scope fixed: 2026-05-13 — **content maintained since; `git log` is the authority on freshness.**

Phase 6 uses Sentry Cloud for error tracking, external uptime monitoring for public endpoints, and API-first structured JSON request logs. The repository wiring is complete; production sign-off still needs owner-supplied Sentry DSNs, external uptime checks, and staging smoke-test evidence.

## Sentry

Configured services:

- API: `SENTRY_DSN_API`. The worker is the same image started with `--worker` and reports under the same DSN.
- Admin app: `NEXT_PUBLIC_SENTRY_DSN_ADMIN`
- Public app: `NEXT_PUBLIC_SENTRY_DSN_PUBLIC`
- Staff app (`web-staff`, the scoring pad): `NEXT_PUBLIC_SENTRY_DSN_SCORING`

Shared metadata:

- `SENTRY_ENVIRONMENT`, default `production`
- `SENTRY_RELEASE`, falling back to `GIT_COMMIT` where supported
- `SENTRY_TRACES_SAMPLE_RATE`, default `0.05`

Tracing is on at 1-in-20 rather than off. With Prometheus deliberately not
adopted (below), Sentry performance is the only source of per-route latency,
slow-query spans and frontend web-vitals — the Runtime Health card samples the
machine every 5 minutes, not individual requests. 5% keeps event-day volume and
Sentry quota modest while still surfacing a route that regresses.

Two notes for anyone changing it:

- `ensure-prod-env.mjs` fills these keys only when **absent**. An explicit `0`
  is a real value, not a sample, so an existing production `.env` keeps its `0`
  until someone edits it by hand. Changing `.env.example` alone changes nothing.
- The `docker-compose.prod.yml` fallbacks stay `:-0`. They fire only when the
  key is missing entirely, and defaulting an outbound-data setting to _off_ when
  unconfigured is the right fail-safe. `.env` is the single owner of the rate.

Empty DSNs disable capture safely. API 5xx responses, unhandled rejections, and uncaught exceptions are sent to Sentry when configured. An uncaught exception, a start that fails and a start not finished within 60 seconds also end the API process: it logs the failure, reports it, waits up to 2 seconds for Sentry to send, then exits 1 (operator rulings 781 and 788-790, 2026-11-15; `common/start-or-exit.ts`, `common/process-failure-handlers.ts`). An unhandled rejection is logged and reported, and the process runs on. The worker follows the same rules: it starts from the same `main.ts`. Next.js apps initialize the Sentry SDK for browser and server runtime capture.

What a report, a trace or a breadcrumb may carry is set in one place, `packages/types/src/sentry-data-collection.ts`, and every one of the seven inits takes its setting and its three hooks from there. It is the privacy policy's §7.1 in code: no cookie, no body, no query string, no URL fragment, no token in a path, no IP on server reports; the browser records the visitor's IP (policy §7.1). Sentry 10's "no personal data" switch sent cookies, tokens, bodies and queries anyway, so an option's name is not evidence: `pnpm observability:review` checks the wiring, and the Sentry 11 slice proved what leaves with an envelope sink. Browser tracing stays on: the `removeTracing` / `excludeTracing` flags would switch it off since Sentry 11, and the gate refuses them.

Trace headers (`sentry-trace`, `baggage`) go to our own hosts only. Left unset, the server SDK adds them to every outgoing request, AI providers included, so the four server inits pass `tracePropagationTargets` from `packages/types/src/sentry-trace-propagation.ts`, built from the same own hosts as their scrubbers. The three browser inits set none: the browser SDK already keeps the headers to the page's own origin. The gate refuses a server init without the shared targets and a browser init that sets any. The targets govern Sentry's own fetch and http instrumentation. The Next servers also register an OpenTelemetry propagator that does not read them; nothing outbound uses it today (Next's own calls build HTML meta tags), but a library that injects through OpenTelemetry would send the headers anywhere.

Since Sentry 11.11, two more things can leave (operator ruling 774, 2026-11-14: kept, written down). A page Next prerenders while the server runs (an ISR refresh, or a dynamic-segment path first rendered on request) carries `<meta name="sentry-cache-origin">` with the `sentry-trace` value of the render that made it: one random trace id, span id and sampled flag, the same for every visitor of that page, written whatever the sample rate; the browser links a visit to it only when that render was sampled. It carries no cookie, IP, user or `baggage`; dynamic pages already carry `sentry-trace` and `baggage` tags. Today no page carries it: Sentry does not start during `next build`, and all 194 routes of the three apps render on demand (the build lists each as `ƒ`), the pages because every root layout reads cookies and headers. A page Next prerenders while the server runs would bring it back; a page prerendered only at build would not. And the API's calls to Anthropic (`@anthropic-ai/sdk` 1.x) and Mistral (`@mistralai/mistralai` 3.x) now become `gen_ai` spans in sampled traces, as its OpenAI and Google calls already did under 11.10. A span carries the request settings (model, token limit, temperature, top_p / top_k, streaming), the response id and model, and the token counts. The prompt and the answer stay out: `dataCollection.genAI` is `{ inputs: false, outputs: false }`. With `SENTRY_TRACES_SAMPLE_RATE` at its 0.05 default, about one AI call in twenty is traced.

Sentry 11.29 (2026-12-23) adds no `dataCollection` option to 11.12's, and our setting names every one. Since 11.13 the SDK can also send a page's `sentry-trace` and `baggage` in a `Server-Timing` response header, the two values its `<meta>` tags already carry. The new `url.path` and `url.scheme` fields of browser fetch spans go through the span hook, which cleans every `url.*` field.

Known issue: frontend source-map upload is not enabled until the owner creates Sentry projects and provides the upload token/project metadata outside git.

## Uptime And Metrics

External uptime checks must be configured by the owner for:

- `https://myclash.fr/`
- `https://api.myclash.fr/health`
- `https://app.myclash.fr/`
- `https://admin.myclash.fr/`
- `https://staff.myclash.fr/`

Expected alert routing: owner phone/email through Better Stack, UptimeRobot, or equivalent. Phase 6 intentionally does not add Prometheus, Grafana, or node_exporter.
Traefik's own counters are on (`--metrics.prometheus`), on a port that is never published: the ops runner reads them once a minute for the ops dashboard's Web traffic page and its alarm (ruling 1637). No Prometheus server is involved.

The worker has no public address: it serves `/health` on `127.0.0.1` only, so no external check reaches it. Docker's healthcheck and the queue tile below watch it. The Event-photo bucket (Scaleway, `PHOTO_BUCKET_*`) is an external dependency of the API and the worker; the photo-storage tile below is its only check.

The Runtime Health card (`/admin/system-versions`, super admin) reads five collectors in `apps/api/src/modules/admin/runtime-health/`: the database, the disk, photo storage, the queues and Redis. A job in the worker runs the same collection every 5 minutes and emails the operator when a metric reaches the configured alert level. The queue tile names each queue and who works it, and goes red when a queue has no consumer; a queue read at 0 is read once more before it counts (ruling 840). A worker that is stopping sends no such alarm (ruling 830), and one that started less than 4 minutes ago checks nothing: a deploy may still be starting the other containers.

VPS-local evidence remains:

- `infra/scripts/status.sh` for container health, disk usage, versions, and backup status.
- Docker healthchecks from `infra/docker-compose.prod.yml`.
- Existing backup/restore evidence from Phase 4.

## Logs

API request logs are JSON lines with:

- `service`
- `event`
- `requestId`
- `method`
- `path`: without its query or fragment; an event-pass code as `[token]`; a percent-encoded
  segment and what follows it as `[encoded]` (`logSafePath`, `common/observability/redaction.ts`)
- `statusCode`
- `durationMs`
- `actorId` when the request had a caller: its kind, then its id, as AuthGuard found it
  (`claimed:<account id>`, `guest:<guest session id>`, `staff:<pad login id>`); never a name or an
  email. A request the rate limit refused carries none: the limit runs before AuthGuard

PII rules:

- Do not log request bodies.
- Do not log raw emails, cookies, authorization headers, tokens, API keys, DSNs, or password-like fields.
- No address's query reaches a log: a link's token rides there (`?token=`, `?token_hash=`). The
  API request log, Fastify's own request line and Traefik's access log
  (`--accesslog.fields.queryparameters.defaultmode=drop`) write the path only, and a logged
  `referer` header loses its query too. Search terms and filters go with it, and the query no
  longer counts toward a route being sensitive.
- What still holds an address, decided (rulings 801-805): Traefik's access log keeps an event-pass
  code that sits in a path (it can drop a whole query, not part of a path); a problem+json answer
  echoes the caller's own address to the caller; GoTrue's own log keeps a Referer with its query
  when it is on the redirect allow list (the Google sign-in callback's one-time PKCE code, useless
  without the verifier the browser keeps).
- No API request-log line, by choice (Fastify's own line records each): a CORS preflight, and
  an address the router refuses (a broken percent escape, an over-long parameter, a target that
  is not a path: `*api/…`).
- Auth, upload/import/export, AI, backup/archive, and tournament query routes are treated as sensitive and omit headers entirely.
  The check reads the path as sent, as the router decodes it, and the route it matched; a path
  that cannot be decoded counts as sensitive.
- Technical logs can include route names and operational IDs.

Retention:

- Docker `json-file` logs rotate at `10m`, `3` files per container.
- Human-searchable long-term log aggregation is owner-side optional for v1; Sentry is the primary error investigation tool.

## Incident Runbooks

DB down:

1. Run `infra/scripts/status.sh`.
2. Check `db`, `api`, and `worker` container health.
3. If data corruption is suspected, stop writes and follow `docs/DATABASE_REVIEW.md` restore/PITR procedure.

Traefik certificate failure:

1. Run `pnpm infra:edge -- --domain myclash.fr`.
2. Inspect Traefik logs and ACME storage permissions.
3. Confirm DNS A/AAAA records point to the VPS.

Disk full:

1. Run `infra/scripts/status.sh` and `docker system df`.
2. Prune old images only after confirming the current deployment image is retained.
3. Verify backups and Postgres remain healthy after freeing space.

Rollback:

1. Run `pnpm rollback:prod` from an interactive terminal. It SSHes to the VPS, runs `infra/scripts/rollback.sh` (which confirms before restoring the database), and re-runs the edge/TLS review afterwards. `--dry-run` shows what it would do without touching the VPS.
2. Confirm API `/health`, public app, admin, and staff after rollback.
3. Record the incident in the incident log.

OAuth/email outage:

1. Check Supabase Auth, SMTP/Resend status, and configured env keys.
2. Keep existing logged-in sessions active; avoid clearing cookies.
3. Post organizer-facing status update if login or transactional email is degraded.

## RTO/RPO

| Data class                   |                RTO target |               RPO target | Evidence                                              |
| ---------------------------- | ------------------------: | -----------------------: | ----------------------------------------------------- |
| Postgres tournament data     |                30 minutes | 24 hours, PITR preferred | Phase 4 restore drill plus production PITR owner task |
| Supabase storage uploads     |                   8 hours |                 24 hours | Backup archive and restore procedure                  |
| Scoring offline device queue | Event-day manual recovery |   Best effort until sync | Offline-first scoring design and device retry         |
| Logs and Sentry events       |                  24 hours |              Best effort | Sentry Cloud retention and Docker rotation            |

## Owner Evidence Checklist

- [ ] Create Sentry projects for API, admin, public, and scoring.
- [ ] Put DSNs into production `.env`; do not commit them.
- [ ] Force a staging API 500 and confirm it lands in Sentry with release/environment.
- [ ] Force a staging frontend error in each Next app and confirm it lands in the right Sentry project.
- [ ] Configure uptime checks for the five public endpoints.
- [ ] Configure a disk-space alert or external VPS monitor.
- [ ] Review incident runbooks and escalation contact.

## Verification

Repository checks:

- `pnpm observability:review`
- API redaction/logger/Sentry unit tests
- `pnpm lint`
- `pnpm typecheck`
- `pnpm test`
- `pnpm format:check`
