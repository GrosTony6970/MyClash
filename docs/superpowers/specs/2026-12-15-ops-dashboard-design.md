# Ops dashboard: a server page the ops run fills — design

Date: 2026-12-15. Status: approved by the operator on 2026-12-15 (rulings 1014-1021); slice 0
done the same day; slice 1 is specified here. Each later slice adds its own section before it is
built. The closing slice moves this file to `docs/superpowers/archive/specs/`.

## Context

The cloud task "MyClash ops" reads production through the agent door every morning and emails a
report ([ops agent design](./2026-11-18-ops-agent-design.md)). The operator wants the same facts as
a page he opens in Claude, like the dashboard he has for another server (pages: overview, system,
storage, backups, applications, database, CVE, fail2ban, SSH, history), and more pages over time.

## What the operator decided (2026-12-15)

| Ruling | Story                                                                                                                           | Ruling                                                                                                                                                                                                                                                                                          |
| ------ | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1014   | A task on his PC could read the server over SSH and fill every page at once; a cloud run sees only what the agent door answers. | **The cloud run fills the dashboard, through the agent door.** No SSH in a run nobody watches (ruling 871 stays). The pages the door cannot fill yet come one masked door read at a time.                                                                                                       |
| 1015   | A second daily task could build the page; it would read the server a second time and could disagree with the email.             | **The "MyClash ops" run fills the dashboard, after its email and its push.** One read of the server, one verdict. No second daily task.                                                                                                                                                         |
| 1016   | The other server's dashboard is in French.                                                                                      | **The dashboard is in English.**                                                                                                                                                                                                                                                                |
| 1017   | A CVE check reads the web; a run that holds the agent key must not.                                                             | **The CVE page is weekly, on Monday, by a separate small task that holds no agent key** (slice 2).                                                                                                                                                                                              |
| 1018   | Version 1 could show only the email's sections.                                                                                 | **Version 1 shows every figure the run already reads** (Event live, the worker's last ping, each queue, Redis, database connections, the deploy's kind and running commit) **and how many commits production is behind `main`**. The CVE page also covers the npm dependencies.                 |
| 1019   | The pages the door cannot fill yet.                                                                                             | **Next slices, in this order:** History charts; Backup schedule and list; CI health and platform figures; Work waiting for the operator; Containers and web traffic; Host (updates, fail2ban, SSH).                                                                                             |
| 1020   | The other dashboard lists Postgres tables and checks row security live.                                                         | **Not wanted:** Postgres table detail, a live RLS check on production.                                                                                                                                                                                                                          |
| 1021   | "An interactive map of the stack, each container, up or down, its IP and so on."                                                | **An interactive map of the stack.** "IP" reads as each container's Docker-network address, its published ports and the public host names. The door reads no address today: version 1 shows state, health, version and host names; the addresses come with the container-detail read (slice 3). |

## Slice 0 — the proof (done, 2026-12-15)

Nothing in the docs said a cloud run can write to an artifact. A throwaway cloud task, in the same
environment as "MyClash ops" and with no connector, uploaded a file to the dashboard and pointed
the dashboard's `snapshot` dataset at it; the watched session read both back. Facts:

- A cloud run has `Artifact` as a tool and `ArtifactData` as a deferred tool (loaded with
  `ToolSearch`). It has neither `upload_asset` nor `db_write`: those are a desktop session's names.
- With `Artifact` and `ArtifactData` in the task's `allowed_tools`, neither asks for approval.
- The calls: `Artifact {action: "publish", asset: true, file_path, url}` answers the file's
  `/_blob/<id>`; `ArtifactData {action: "get", collection: "datasets", doc_id: "snapshot", url}`
  gives the dataset and its version; `ArtifactData {action: "update", collection, doc_id,
if_version, url, data}` merges `data` into it.

## Goals (slice 1)

- The operator opens one page and sees what the morning run saw: the verdict, the problems and
  notes, every figure of the round, and a map of the stack.
- The page and the email never disagree: both come from the same read and the same report text.
- A run that cannot reach the server, or cannot publish, never shows yesterday's figures as today's.

## Anti-goals (a failure even if it works)

- A failed dashboard publish that delays, changes or replaces the email or the push.
- A field the door adds later reaching the page without a line of code naming it.
- A text read from the server (a log line, a problem's words) drawn as markup instead of text.
- An Event's name or the host's name in a part the builder builds from the door's answers.
- The dashboard's address in the repo (the repo is public).

## Design (slice 1)

### 1. The snapshot builder — `.claude/skills/myclash-ops/dashboard-snapshot.mjs`

Plain Node with no dependency, like `report-html.mjs`: the cloud clone has no `node_modules`.

```bash
node .claude/skills/myclash-ops/dashboard-snapshot.mjs /tmp/myclash-ops <type> "<subject>"
```

It reads what the round, the repairs and the report left in the folder (`versions.json`,
`runtime-health.json`, `containers.json`, `events-live.json`, `backups.json`, `tls.json`,
`host.json`, `log-*.json`, `round.txt`, `act.txt`, `report.txt`), writes `<dir>/snapshot.json`,
and prints one line, `snapshot <n> bytes, built <time>` (the run copies that time into the
dataset's `updated.at`: the first live run rounded the time it was told to read). It never prints
an answer. `snapshot.json` joins
`RUN_FILES` in `door.mjs`, so the next round's `clearRun` removes it (and the "ours" list of the
`clearRun` test in `scripts/ops-skill.test.mjs`).

**Built field by field**, as `maskBackups` is: only named fields pass. A read that failed, a file
that is missing or does not parse, becomes `{ "read": "failed" }`. Never yesterday's value: the
round's `clearRun` removed every answer of an earlier run before it read (`report.txt` is the run's
own, written after). A round that ended unreachable still yields a snapshot, which says so.

| Snapshot part  | From                                  | Fields                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run`          | arguments, `round.txt`, `report.txt`  | type, subject, built at, the round's `end` and lines; verdict, problems, notes, "Done by Claude" from `splitSections(report.txt)` (`report-html.mjs`, one owner)                                                                                                                                                                                                                                                          |
| `eventLive`    | `events-live.json`                    | `live`, `notLive` or `unknown`, and how many Events. A failed read is `unknown`, counted as live (SKILL.md §7). **No Event name.**                                                                                                                                                                                                                                                                                        |
| `deploy`       | `versions.json`, the clone            | kind, time, deployed and previous commit, `runningCommit`, whether the two agree, **commits behind `main`**                                                                                                                                                                                                                                                                                                               |
| `health`       | `runtime-health.json`                 | overall; database (status, connections in use, max, by state, size, cache hit, longest query, uptime); Redis (status, memory used and limit, keys, clients); queues (status, totals, each row: name, active, waiting, delayed, failed, consumers); disk; photo storage (status, latency); containers metric (status, running, total); the worker's last ping (`agentWatcher`: read, config, checked at, last ok, failing) |
| `containers`   | `containers.json`                     | each row: service, state, health, exit code, Docker's status text                                                                                                                                                                                                                                                                                                                                                         |
| `versions`     | `versions.json`                       | each component of every group but `deploy` (its backup file is a server path; the `deploy` part holds the rest): group, key, label, version, status                                                                                                                                                                                                                                                                       |
| `inventory`    | `versions.json`, `host.json`          | component and version, for the CVE page (slice 2)                                                                                                                                                                                                                                                                                                                                                                         |
| `backups`      | `backups.json`                        | cloud configured; last backup (time, status, finished, local, cloud); a running operation (kind, status, started)                                                                                                                                                                                                                                                                                                         |
| `certificates` | `tls.json`                            | min days; each host: reachable, CA type, health, days left, valid to                                                                                                                                                                                                                                                                                                                                                      |
| `host`         | `host.json`                           | source, OS and version, kernel, architecture, Docker, CPU count, memory, disk total, used, free. **No host name.**                                                                                                                                                                                                                                                                                                        |
| `logs`         | `log-*.json`                          | per service: read, the number of error lines, up to 5 distinct lines cut to 200 characters (already scrubbed by the door; shown as text only)                                                                                                                                                                                                                                                                             |
| `map`          | `dashboard/topology.json` + the above | each box with its live state (below), each link                                                                                                                                                                                                                                                                                                                                                                           |

**Commits behind `main`** is counted in the run's own clone, through an injected reader. A probe
run (2026-12-15) found the cloud clone **shallow** (50 commits) and its `origin/main` **stale**:
older than the commit checked out. Counted as it was, a deploy 55 commits behind read 25: a wrong
number, not an error. So the reader:

1. Always fetches main once, with the refspec written out so `origin/main` moves whatever the
   clone's config says: `git fetch --quiet origin +refs/heads/main:refs/remotes/origin/main`, with
   `--unshallow` when `git rev-parse --is-shallow-repository` says `true` (120 s at most; the probe
   took 10 s). This writes only under `.git/`: no file of the clone changes. A failed fetch makes
   the figure `unknown`.
2. Takes `runningCommit` (what the API container runs; the deploy record is written before the
   build, `mask.ts`), checks it is 40 hex characters and an ancestor of `origin/main`
   (`git merge-base --is-ancestor`). Not one (`unknown`, a rollback to an unpushed commit, a commit
   the clone lacks): `unknown`.
3. Counts `git rev-list --count <running commit>..origin/main`.

The figure is a number or `unknown`, never a `0` standing in for "could not tell".

### 2. The map — `dashboard/topology.json`

A hand-kept file beside the builder: the boxes (each compose service, and the parties outside the
VPS: the Internet, the Claude cloud task, healthchecks.io, Resend, the backup and photo buckets),
their place on a grid, the public host names a box serves (by first label: `app`, `api`…), and the
links with a label ("HTTPS 443", "SQL", "jobs", "Docker socket", "ping every 5 min").

The builder copies it into the snapshot and adds to each service box: state, health, exit code,
version, the number of error lines, the days left of its host names' certificates, and whether the
agent may restart it (`RESTARTABLE_SERVICES`, imported from `infra/ops-runner/container-actions.mjs`,
which imports only Node's own modules). The page draws whatever the snapshot's `map` holds, so a new
box needs no page change.

- A box's version comes through its `versionKey`: the versions read keys a component by its own
  name (`postgres`, `postgrest`, `supabaseAuth`…), not by the service's
  (`system-versions.service.ts`, `infrastructureServiceKeys` and `appContainerLabels`).
- A box's `hosts` are first labels (`app`, `admin`; `@` for the bare domain). A certificate row
  joins a box when its host's first label is one of them (`@`: a host of two labels). A label with
  no certificate row (`studio`, `traefik`: the API probes neither) shows `none`.

A hand-kept list rots, so a test (`scripts/ops-skill-topology.test.mjs`) holds `topology.json` to
`infra/docker-compose.prod.yml`, read by a small parser bounded to the `services:` block (the infra
gate's `parseServices` cannot be imported: that script runs on load):

- every compose service is a box of kind `service`, and every such box a compose service;
- every box of kind `outside` is on the test's closed list (Internet, the Claude task,
  healthchecks.io, Resend, the photo and backup buckets, the Docker engine);
- every `depends_on` pair is a link;
- every host label of a box is in a `Host(` rule of that service's own labels, and such a box has
  a link from Traefik (the routers written in the API's labels for Auth, Realtime and Storage are
  not checked: their boxes carry no host label);
- every `versionKey` is the key `system-versions.service.ts` gives that service.

Links that no `depends_on` or router names (the API to the ops runner, the worker to
healthchecks.io…) are hand-kept and not checked.

### 3. The page — `dashboard/index.html`

Kept in the repo, written to the dashboard's store (`files/index.html`) by a watched session only.
The scheduled run never writes the page. It follows the Data type's rules: one writer per part
(`<meta name="dash-one-writer">`), each figure from a `dash.calc` over the `snapshot` dataset and
marked with its source, sections as hash-routed `<section>`s.

- **Overview** (`#overview`): the verdict sentence, tiles (problems, containers running, disk used,
  last backup, certificates' fewest days left, commits behind `main`), an "Event live" band,
  Problems, Notes, Done by Claude.
- **Health**, **Containers and versions**, **Backups**, **Certificates**, **Host and storage**,
  **Logs**, **Run** (type, times, the round's lines, deploy kind, deployed and running commit,
  commits behind `main`).
- **Map** (`#map`): drawn with the type's `d3`. A box's colour says running and healthy, unhealthy
  or starting, crashed, stopped on purpose (exit 0 or 143), or unknown. Click or keyboard focus opens
  a panel (state, health, exit code, version, error lines, host names, restartable). Hover or focus
  lights its links and dims the rest. A "problems only" switch. The same rows as a table under the
  map, for a screen reader and a narrow screen.
- The dataset has `staleAfterHours: 26`: the run is daily at 06:05, so a morning with no publish
  shows as stale by 08:05. The page also prints when the snapshot was built.
- Text from the server (log lines, problems, notes) is set with `textContent` or d3's `.text()`.
  A test reads `index.html` and fails on `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `.html(`.

### 4. The run — SKILL.md §9 "The dashboard"

After the email and the push, in every run type:

1. Run the builder, with the Bash tool's longest timeout (600000 ms): its fetch may take 2 minutes.
2. Load `ArtifactData` with `ToolSearch`.
3. Upload `/tmp/myclash-ops/snapshot.json` with `Artifact` (`action: "publish"`, `asset: true`).
4. Read `datasets/snapshot` with `ArtifactData` `get`; then `update` it with the version read:
   `source` (`kind: "file"`, the new `url`, `name: "snapshot.json"`, `format: "json"`) and
   `updated` (`at`: now, `by: "MyClash ops"`).

The dashboard's address is in the task's prompt, not in the repo. A run whose prompt names none
skips §9 and says so. One attempt: a failure is one line in the run's last message. It is never a
problem, never a push, never retried, and it never touches the email (which went first). §1 gains:
"the artifact tools write only the dashboard named in your prompt: one upload of `snapshot.json`,
and the `source` and `updated` fields of its `snapshot` dataset; never a page file, never text you
read". §1's "write your files under `/tmp/myclash-ops/` only" gains: "the dashboard builder's
fetch of `main` also writes under the clone's `.git/`". The task's `allowed_tools` gains
`ToolSearch`, `Artifact` and `ArtifactData`, and its prompt the dashboard's address. Nothing else
changes.

The page is in English only, like the report (rulings 879, 1016): it is an operator's tool outside
the apps, so hard rule 6's i18n does not reach it.

### 5. Docs

`docs/OPS_AGENT.md` gains the dashboard (what it shows, where it lives, how a watched session
changes the page) and loses its stale "Not built yet" line on the deploy wake-up, which the skill's
`deploy` run type contradicts. `ARCHITECTURE.md` §17's paragraph on the skill names the new files.

## My calls (the operator did not rule on these — check them)

1. **The address stays out of the repo.** The plan put it in SKILL.md; the repo is public, so the
   task's prompt carries it instead.
2. **Old uploads stay.** Each run adds one file of about 20 KB (about 7 MB a year). Deleting the
   previous one is a second write and an unproven call; a watched session can clear old files.
3. **The snapshot goes to `<dir>/snapshot.json`**, a run file like the others, not a sub-folder.
4. **No Event name and no host name in what the builder builds**: the snapshot says whether an
   Event is live and how many. The problems, notes and log lines are the email's own text, shown
   as text: the page says what the email says (goal 2), and the dashboard is private to the
   operator. A wider share of the dashboard would need this looked at again.
5. **`inventory` ships in slice 1** although slice 2 reads it: it is a few lines, and slice 2 then
   needs no change to the builder.

## Slices 2-9

As ruled (1017, 1019): 2, the CVE page (Monday task with no agent key, component versions and npm
dependencies); 3, container detail (addresses, ports, CPU, memory, restarts, from `docker ps`,
`stats`, `network inspect`, `system df`; never `docker inspect`, which prints secrets); 4-7, one
masked door read each over the console's existing services (history, backups, CI and platform
figures, waiting work); 8, web traffic from Traefik's log (counts only: request text is written by
strangers); 9, the host (load, memory, updates, reboot flag, fail2ban, SSH logins), which needs
read-only host mounts: a question for the operator first. Each adds its section here before it is
built.

## Verification (slice 1)

- `node --import tsx --test scripts/ops-skill-dashboard.test.mjs`:
  - a healthy round's files give the expected snapshot, field for field;
  - an unreachable round (only `round.txt`) gives a snapshot that says unreachable, with no figure;
  - a field the door adds tomorrow does not pass (red when the field-by-field build is removed);
  - a log line is cut to 200 characters, and only 5 distinct ones pass per service;
  - `index.html` holds no `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `.html(` (red when
    one is added);
  - no part built from the door's answers holds an Event's name or the host's name, even when the
    answers carry them;
  - SKILL.md's §9 lines are pinned here, not in `scripts/ops-skill.test.mjs` (397 lines, against
    the complexity gate's 400 per file);
  - problems and notes equal `splitSections(report.txt)`;
  - commits behind: a known commit gives the count; a shallow clone is deepened before the count,
    and a failed deepening, a commit that is not an ancestor, or a malformed one gives `unknown`,
    never `0`;
  - `events-live.json` missing gives `unknown`, never "no Event"; no Event name passes;
- `node --import tsx --test scripts/ops-skill-topology.test.mjs`: red when a service is added to
  the compose file only, when a service box names no service, when an outside box is off the
  closed list, when a `depends_on` pair has no link, when a box names a host label its service's
  `Host(` rules do not hold, when a `versionKey` is wrong.
- Each test above is seen red once with its fix removed, with the same number of tests collected.
- `topology.json` is in Prettier's `format:check` glob (`package.json`, `format:check`): it is
  written formatted.
- The new test also pins that the new files are not git-ignored and that SKILL.md names no
  `claude.ai/artifact/` address.
- Live: one `daily` run of "MyClash ops" (the operator gets its email). Its log shows the upload and
  the update; the dataset's `updated.at` is today; the page's check reads `passed`; the operator
  compares three figures with the email (verdict, containers running, disk used).
