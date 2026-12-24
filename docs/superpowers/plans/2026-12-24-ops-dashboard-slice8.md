# Ops dashboard slice 8 (Web traffic) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A "Web traffic" page that says how busy MyClash was and whether the server coped, and a wake-up of
the ops agent when a strain lasts 10 minutes.

**Architecture:** Traefik counts requests on its internal entrypoint. The ops runner reads the counts, the
host's processor and memory, and each container's processor use once a minute, and folds them into hours,
days and strains in `data/traffic.json`. The worker's 5-minute check asks for the open strain; the door,
the run's snapshot and the page read the file's answer.

**Tech stack:** Traefik 3.8.3, plain Node (runner, skill), NestJS (door, worker), the Data-type page.

**Spec:** `docs/superpowers/specs/2026-12-15-ops-dashboard-design.md`, "Slice 8" (rulings 1633-1640).

## Global constraints

- Requests are counted, never people: no text says visitor, reader, people or audience (policy §2.7).
- No address, path or router name leaves the runner; none is in the file, a log line or an answer.
- Slow = a `GET` over 1 s, share of `GET`s. Error = 5xx, share of requests. Only `protocol="http"`, `websecure`.
- Strain, over the last 10 minutes: processor > 85 %, memory > 90 %, slow > 5 % (500 `GET`s), errors > 2 %
  (500 requests); each reason alone, up to 2 unread minutes; never in a deploy or a restore.
- One alarm per strain, over after 30 calm minutes; at most one in 3 hours; three tries.
- 8 days of hours, 366 days, strains of 366 days.
- `docker inspect` only with a fixed template (ruling 1026). Files under 400 lines, functions under 50.
- Commits: one concern each, `gates-select.sh` between them, the full chain once before the push.

## Shapes (every task uses these names)

```
Counts   = { requests, gets, slow, errors }                       // whole numbers
SITES    = ['public', 'api', 'admin', 'staff', 'marketing', 'other']
Minute   = { slot, marked, cpu, memory, sites, containers }       // slot = floor(ms / 60000);
           // cpu, memory: 0-100 or null; sites: Record<site, Counts> or null;
           // containers: [{ service, percent, processors }] or null
Hour     = { hour: ISO, read, marked, cpu, memory, nearest: { service, percent, processors } | null, sites }
Day      = { day: 'YYYY-MM-DD', requests, gets, slow, errors, peakHour: ISO, peakRequests, cpu, memory }
Strain   = { from: ISO, to: ISO, minutes, reasons: ('processor'|'memory'|'slow'|'errors')[] }
GET /traffic      -> { generatedAt, since, hours, days, strains }
GET /traffic/now  -> { generatedAt, strain: Strain | null }        // the open one: `to` under 30 minutes ago
```

## Review focus

- Traefik drops a router's counters when its container stops: they come back from 0 (task 2).
- The runner is replaced by a deploy: the file goes on, the 10-minute window starts empty (tasks 4, 5).
- The hour that happens twice in October, and the day of 23 hours in March (task 4).
- A container that restarts: its processor counter goes back to 0 (task 3).
- The first morning: one hour of life, no full day, no strain (task 9).

---

### Task 1: Traefik counts

**Files:** `infra/docker-compose.prod.yml` (traefik `command`), `scripts/check-infra-review.mjs`, new
`scripts/lib/traefik-metrics-review.mjs` + `.test.mjs`.

**Produces:** `http://traefik:8080/metrics` on the `myclash` network; `traefikMetricsFindings(service): string[]`.

- [ ] Test: the real compose block gives `[]`; a finding for each missing flag, for a published port that is not
      `80:80` or `443:443`, and for `--api.insecure`.
- [ ] Flags: `--metrics.prometheus=true`, `--metrics.prometheus.addrouterslabels=true`,
      `--metrics.prometheus.addserviceslabels=false`, `--metrics.prometheus.buckets=1`.
- [ ] `pnpm infra:review` green. Commit.

### Task 2: from Traefik's text to counts by site

**Files:** new `infra/ops-runner/traffic-counts.mjs` + `.test.mjs`, `traffic.fixtures.mjs` (text saved from
the pinned Traefik).

**Produces:** `SITES`; `SITE_OF_ROUTER: Record<string, site>` (names without `@docker`);
`parseMetrics(text): Map<string, number>` (one entry per series used, throws on a text without
`traefik_entrypoint_requests_total`); `countsBetween(before, after): Record<site, Counts>`.

- [ ] Tests: two routers of one site add up; websocket and sse series and the entrypoint `web` are not
      counted; `other` = the entrypoint less the placed routers, never under 0; a series that shrank, or was
      absent before, counts from 0; a cut text throws; `SITE_OF_ROUTER` equals the compose file's router
      names, no more, no less; no router name in the answer.
- [ ] Implement, commit.

### Task 3: the load of a minute

**Files:** new `infra/ops-runner/traffic-load.mjs` + `.test.mjs`.

**Consumes:** `parseCpu`, `cpuPercent`, `parseMemory` (`host-machine.mjs`).

**Produces:** `createLoadReader({ read, docker, run, now }): () => Promise<{ cpu, memory, containers }>`,
each `null` when not read; `dockerGet(path)` over `/var/run/docker.sock`; `LIMIT_TEMPLATE`.

- [ ] Tests: the first call has no processor (nothing to compare); the second is the average between the two;
      memory = used share; a container's percent is of its own `NanoCpus`; a container with no limit is
      measured against the host's processors; a restarted container (smaller counter) is left out of that
      minute; only `myclash-<service>` containers; limits are inspected once per container id, with the
      pinned template; Docker silent leaves processor and memory whole.
- [ ] Implement, commit.

### Task 4: strain, hours, days

**Files:** new `traffic-strain.mjs`, `traffic-book.mjs`, each with a test, in `infra/ops-runner/`.

**Produces:** `LIMITS`; `strainOf(minutes, slot): reason[]` (the last 10 slots); `sustained(minutes, slot):
{ service, percent, processors } | null`; `emptyBook(nowIso)`; `addMinute(book, minutes, minute, timeZone):
Book` (pure); `openStrain(book, slot): Strain | null`; `readBook(rootDir, warn)`, `saveBook(rootDir, book)`.

- [ ] Tests, strain: 9 minutes and 10; each limit just under and over; 499 and 500; 2 unread minutes and 3;
      Traefik silent with a full processor; a marked minute; slow uploads never count (a `POST` is no `get`).
- [ ] Tests, book: `from` is the first of the 10 minutes; a second strain 29 minutes later extends, 31 later is
      new; the minutes counted once; midnight in Paris; the two clock changes; the peak hour moves; a marked
      minute counts its requests and gives no processor; the 8 days and 366 days cut; a cut file warns and
      starts anew; a book saved and read back goes on.
- [ ] Implement, commit.

### Task 5: once a minute, and two routes

**Files:** new `infra/ops-runner/traffic.mjs` + `.test.mjs`; `server.mjs`.

**Produces:** `createTraffic({ rootDir, readMetrics, readLoad, marked, now, timeZone, warn }): { tick(),
start(), now(), answer() }`; `GET /traffic`, `GET /traffic/now`.

- [ ] Tests: a failed read is an unread part, and its requests come with the next good read; a gap over 10
      minutes sets the start only; two ticks in one minute write one slot; a tick still running is not
      doubled; `marked` when a deploy or a restore runs; a tick never throws, and warns once per change of state,
      with no address and no router name.
- [ ] Wire: `marked = deployRunning() || a running 'restore' operation`; the timer aligned to the minute,
      `unref`ed; nothing awaited before `listen`.
- [ ] Throwaway containers: the pinned Traefik, the runner's real image, a load; `/traffic/now` before and
      after a real strain (limits lowered by the test only); the processor time of one tick. Commit.

### Task 6: the alarm

**Files:** new `apps/api/src/workers/wake-notice.ts` (from `sign-in-watch.ts`), `sign-in-watch.ts`, new
`traffic-watch.ts` + test, new `apps/api/src/modules/admin/runtime-health/traffic-state.ts` + test,
`agent-trace-reader.ts`, `runtime-health-monitor.worker.ts`, `workers.module.ts`, fixtures.

**Produces:** `WakeNotices.tell(due: (state, now) => string[], now): Promise<'nothing'|'told'|'failed'|'skipped'>`
(tries, saved before the call); `TRAFFIC_STATE_KEY`; `wasTold(state, strain): boolean`;
`TrafficWatch.tick(now)`; `OpsAgentTraceReader.readTraffic()`.

`wasTold`: a notice within the strain (to an hour after its end), or less than 3 hours before its end.

- [ ] The sign-in tests stay as they are and stay green over the extracted code.
- [ ] Tests: one call per strain with the text `alert traffic`; none for a second strain within 3 hours; one
      when it still lasts 3 hours after the notice; a failed call three times; a failed read wakes nobody and
      forgets nothing; a later strain's notice does not cover an earlier one whose call failed; the worker asks
      after the sign-ins and before the health read, and a fault there costs neither.
- [ ] Implement, commit.

### Task 7: the door

**Files:** new `agent-traffic.service.ts` + test, `mask-traffic.ts`, `ops-agent.controller.ts`,
`ops-agent.module.ts`; the walls (`public-routes.test.ts`, `route-authz.test.ts`,
`agent-door.wall.test.ts`); `pnpm openapi:emit`, `pnpm openapi:client`.

**Produces:** `GET /ops-agent/traffic`: `{ generatedAt, read, since, hours, days, strains: (Strain & { told })[] }`.

- [ ] Tests: planted markers pass at no depth; a service off the list is `null`, a site off the list is
      dropped; a runner that does not answer is `read: 'failed'`; told unknown reads as not told.
- [ ] Implement, commit.

### Task 8: the run

**Files:** `door.mjs` (`HEALTH_READS`), new `dashboard-traffic.mjs`, new `traffic-lines.mjs`,
`dashboard-snapshot.mjs`, `SKILL.md`, new `scripts/lib/ops-traffic-fixture.mjs`, new
`scripts/ops-skill-traffic.test.mjs`.

**Produces:** `trafficPart(answer)`: `{ read, since, generatedAt, hours (7 days, totals per hour), sites (7-day
totals), days, strains, peak, verdict }`; `trafficProblems(part, { woken })`; the command
`traffic-lines.mjs <dir> [traffic]`: `problem: …` lines and exit 3, or `none` and exit 0.

- [ ] Tests: told already and calm print `none`; not told in the last 26 hours is a problem with its times,
      reasons and figures, "still going on" or "over"; woken and not read is a problem; woken and nothing
      found says so; the SKILL names the file, the word and the command.
- [ ] Implement, commit.

### Task 9: the page

**Files:** `dashboard/index.html`, `dashboard/mc.css`, new `scripts/ops-skill-dashboard-traffic-page.test.mjs`.

- [ ] `onHour` and `pointsAnHour` take the drawing's own page (`closest('section')`), so History and Web traffic
      share them.
- [ ] Tests: the lead, the verdict of the whole week, the four figures, three charts of 168 hours with one
      hovered hour, a gap, a marked and an orange hour, the table, the 20 busiest and every day, the sites, the
      "own limit" line, "Counting since", missing and failed; the menu and the Overview unchanged; the words
      visitor, reader, people and audience nowhere on the page.
- [ ] A local render at 1440, 1100 and 420 px (dark) and 1440 px (light). Commit.

### Task 10: docs, review, checks

- [ ] `ARCHITECTURE.md`, `OPS_AGENT.md`, `OBSERVABILITY_REVIEW.md`, `SECURITY_POSTURE.md`; the spec's closing notes.
- [ ] Every guard broken in turn: red, then restored by bytes.
- [ ] A fresh whole-slice review (`code-architecture-reviewer`), one fix pass.
- [ ] The full chain once. Delete this plan. Ask the operator before the push.
