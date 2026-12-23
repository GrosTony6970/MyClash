# Ops dashboard slice 9: the server page — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkboxes.

**Goal:** the dashboard and the morning email say what to do on the server, and a sign-in that is not a
listed account with a listed key is told within minutes.

**Architecture:** the ops runner reads the host through read-only windows and answers figures. The API's
door masks them for the daily run; the worker's 5-minute check asks for unlisted sign-ins and wakes the
ops agent. The run's script writes every sentence, for the email and the page.

**Tech stack:** Docker Compose, plain Node in the runner, NestJS, plain Node scripts, the "Data" page.

**Spec:** `docs/superpowers/specs/2026-12-15-ops-dashboard-design.md`, "Slice 9" (rulings 1621-1632).

## Global constraints

- A part that was not read is `failed`, never "nothing". A missing or empty window, a cut output, a
  timeout and a week with no line of sshd are failures.
- Nothing of a log goes into the runner's or the API's log: no line, name, address or tool's error text.
- An address is cut in half in the runner, before it leaves it. No name from a failed attempt leaves it.
- A sign-in counts only from `_UID=0` and `_EXE` = sshd's own program, whole shape
  `Accepted <method> for <account> from <address> port <n>`.
- One push per account per day (1632). Orange: a restart or an update at 7 days, a security update when the
  installer had its turn (1623, 1630). Red: an unlisted sign-in, 26 hours.
- No private detail in a committed file: no account name, fingerprint or address of the real server.

## Facts proved in throwaway containers (2026-12-23)

- Debian 13's sshd logs as `/usr/lib/openssh/sshd-session`, uid 0, `Accepted publickey for A from X port N
ssh2: ED25519 SHA256:…`; a password has no fingerprint. `logger` can forge the text, never those fields.
- One failed connection ends with one line `Connection closed by|reset by|Disconnected from|Disconnecting
(authenticating|invalid) user …`.
- `journalctl` exits 1 with nothing on stderr when no line matches, also for an empty folder.
- `apt list --upgradable` over the host's folders shows held packages and new kernels; `apt-get -s` fails
  as soon as one package is broken. An empty folder answers exit 0 and an empty list, with `W:` lines.

## Review focus

1. An empty folder answers "no update" and "no sign-in" with exit 0 or 1: both must read `failed`.
2. A stranger's name that quotes a success; a name of an odd shape must alarm, not vanish.
3. A failed read between two good ones must not wake twice; a failed call must be tried again.
4. The alert run that cannot read `server` must not say "all good".
5. The runner re-created by a restore: the new windows are absolute host paths, so compose sees no change.

---

### Task 1: the windows and the image

**Files:** `infra/docker-compose.prod.yml`, `infra/ops-runner/Dockerfile`, `.env.example`,
`scripts/lib/ops-runner-mount-review.mjs` (+ its test).

**Produces:** `/host/run`, `/host/var/log/journal`, `/host/var/lib/{fail2ban,apt,dpkg}`, `/host/etc/apt`, all
read-only; `HOST_KNOWN_LOGINS` in the runner's environment; `hostWindowFindings(service)`.

- [ ] Test: each window once and `:ro`; one more `/host` mount, or one without `ro`, is a finding.

### Task 2: the runner's readers

**Files:** create in `infra/ops-runner/`: `host-machine.mjs` (load, memory, uptime, restart flag),
`host-updates.mjs`, `host-logins.mjs`, `host-seen.mjs`, `host-server.mjs` (the three answers), a test each,
`host-logins.fixtures.mjs` (the real lines, with documentation addresses); modify `server.mjs`,
`spawn-capture.mjs` (`streamLines`).

**Produces:**

```js
readServerState(deps); // GET /server-state: { generatedAt, machine, restart, updates }
readServerLogins(deps); // GET /server-logins: { generatedAt, listSet, logins, failures, bans }
readRecentStrangers(deps); // GET /server-logins/recent: { generatedAt, read, listSet, strangers: [{ account, at }] }
```

- [ ] Tests over the recorded lines, and each failure of the constraints above.

### Task 3: the door

**Files:** `apps/api/src/modules/ops-agent/agent-server.service.ts`, `mask-server.ts`, a test; the
controller, module, route walls (19 routes), generated client.

**Produces:** `GET /ops-agent/server` → `{ generatedAt, state: … | { read: 'failed' }, logins: … | { read:
'failed' }, toldAccounts }`; a stranger's row carries `told`.

### Task 4: the 5-minute check

**Files:** create `apps/api/src/workers/sign-in-watch.ts` + test; modify `ops-agent-wake.ts` (a public
`fireText`), `runtime-health-monitor.worker.ts`.

**Produces:** `SignInWatch.tick(now)`; state `ops-agent:sign-ins` in Redis: `{ [sha256(account)]: { toldAt,
tries, triedAt } }`.

- [ ] Tests: once per account per day; a second account; a failed read; a failed call, three tries; an
      empty list; the state holds no name; it runs when the health check throws.

### Task 5: the run, the snapshot, the email

**Files:** create `.claude/skills/myclash-ops/dashboard-server.mjs`, `server-lines.mjs`,
`scripts/ops-skill-server.test.mjs`, `scripts/lib/ops-server-fixture.mjs`; modify `door.mjs`,
`dashboard-snapshot.mjs`, `report-html.mjs` (14 sections), `SKILL.md`.

- [ ] Every sentence of spec F and G; the exit code of `server-lines.mjs` says when it is a problem.

### Task 6: the page

**Files:** `dashboard/index.html`, `mc.css`, the harness, `scripts/ops-skill-dashboard-server-page.test.mjs`.

### Task 7: docs, review, gates

- [ ] The runner's image built and run with real windows over the throwaway Debian.
- [ ] Break every guard; a fresh whole-slice review; one fix pass; delete this plan; full gates; push.
