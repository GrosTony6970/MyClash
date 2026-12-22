# Ops dashboard slice 5 (the Backups page) — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Executed inline in the
> planning session (the operator, 2026-12-22: "write the plan and start building"); one fresh
> `code-architecture-reviewer` over the whole slice before the gate chain.

**Goal:** the dashboard's Backups page says, for each of the last 30 due backups, whether it was
covered, and turns orange when the schedule is off.

**Architecture:** the ops runner records two more facts per run and answers `GET /backup-history`;
the agent door passes it on field by field; the run's script judges each night; the page draws it.

**Tech stack:** plain Node (`node --test`) for the runner, the skill and the page (jsdom harness);
NestJS + vitest for the door; React + vitest for the console's one line.

**Spec:** `docs/superpowers/specs/2026-12-15-ops-dashboard-design.md`, "Slice 5" (rulings 1601-1605).

## Global constraints

- No file name, path, error text, or shell output crosses the door; every field is copied by name.
- The page is English only; the console's line is in `en` and `fr`.
- Results: `worked`, `made good`, `no copy in the bucket`, `no copy left`, `failed`, `missed`,
  `not run`, `not run yet`, `running now`. Last **30** due times; the menu counts **7 days**.
- The page's script: no drawing inside a drawing, none that hides itself, no `innerHTML`.
- The live store page must keep working on today's production snapshot (no `backupNights`, no
  `cloudRead`): both absent change no word and no colour.
- Each new test is seen red with its guard removed (`falsify.mjs`), same collected count.
- Files stay under 400 lines; a moved line-keyed entry in
  `docs/code-quality-complexity-baseline.json` is re-pointed in the same commit.

## Review focus

1. Production's present history: records with no `dueAt` and no `bucketUsed`, and a schedule file with
   no `timingSince` → no false red night (Task 3, Task 5).
2. A backup file with no record (the record was lost): covered, never `not run` (Task 5).
3. A repair at 06:08 whose second reads fail or answer 404: the round's word stays, both parts agree
   (Task 4, Task 5).
4. A schedule at 23:30 UTC, and the March and October nights: right day and hour in Paris (Task 6).
5. The bucket not answering on a morning when a night also failed: the night stays red, the bucket
   column says "not read" (Task 5).

## Task 1: a dump that fails half-way leaves no file

**Files:** `infra/scripts/backup.sh` (the two `else` branches at "pg_dump failed" and "Storage
archive failed"); test `infra/ops-runner/backup-script-run.test.mjs`.

- [ ] Tests, with a `docker` stub that prints half a dump then exits 1 on `exec` / `run`, answers
      `volume inspect` 0: after the run, no `db-*` / `storage-*` file is in `backups/nightly`, and the
      output says `pg_dump failed` / `Storage archive failed`. A third: both succeed and a stub `aws`
      exits 1 with the four `BACKUP_SCW_*` set → both files are still there, output says `Upload failed`.
- [ ] Red, then `rm -f "$PG_FILE"` / `rm -f "$STORAGE_FILE"`, green.
- [ ] Commit `fix(backup): a dump that fails half-way leaves no file to restore from`.

## Task 2: a bucket that does not answer is not an empty one; a failed run borrows no copy

**Files:** `infra/ops-runner/backup-core.mjs`, `server.mjs`; `scripts/check-infra-review.mjs`;
`apps/api/src/modules/admin/dto/admin-backups.dto.ts`, `backups.service.ts`;
`apps/api/src/modules/ops-agent/mask.ts`; `.claude/skills/myclash-ops/dashboard-snapshot.mjs`,
`dashboard/index.html`. Tests beside each.

**Produces** (`backup-core.mjs`):

- `setOfRun(run, sets): set | null` — `sets` are `backupSetsFromArtifacts` rows; an `upload` set never
  matches; a `code` starting `scheduled_backup_missed`, or no `startedAt` / `finishedAt`, is `null`;
  else the newest set with `floor(startedAt to the second) <= timestamp <= finishedAt`.
- `backupSetTime(timestamp): number` (ms; `NaN` when the shape is wrong).
- `isWhole(place): boolean` — its artifacts hold a `db` and a `storage`.
- `readBucket(configured, list): Promise<{ cloudRead: 'ok' | 'failed' | 'off', artifacts }>`.
- `deriveLastBackup(history, sets, cloudRead = 'ok')` — the copies are `isWhole` of the run's own set
  (the newest server set when nothing is recorded); `cloudAvailable` is `null` when `failed`.

- [ ] Tests for each of the above (start second, end, outside, missed, upload; failed run with no file
      → `localAvailable: false`, replacing the test that pinned `true`).
- [ ] `server.mjs`: `listCloudArtifacts()` always throws on a failed listing (the option goes; the
      three deleting callers and the two texts pinned in `check-infra-review.mjs` lose it);
      `backupsResponse` uses `readBucket` and returns `cloudRead`; `statusResponse` passes it on.
- [ ] DTO: `cloudAvailable: boolean | null`; `cloudRead?: 'ok' | 'failed' | 'off'` on
      `BackupStatusDto` and `BackupListResponseDto`. `maskBackups` → `cloudRead` (one of the three words,
      else `null`). Snapshot `backups.cloudRead` (`word`).
- [ ] Page: `cloudRead === 'failed'` → the bucket box's state is `unread`, "Copy in the bucket" reads
      `not read`, `overview.unread` gains `the backup bucket`; the last backup's word is not `no copy`.
- [ ] Commit `fix(backups): a bucket that does not answer is not an empty one`.

## Task 2b: the console says so

**Files:** `apps/web-admin/app/admin/backups/page.tsx`, `page.test.tsx`, the `en` / `fr` messages.

- [ ] Test: `cloudRead: 'failed'` shows `admin.backups.cloudNotRead` above the list; `ok` does not.
- [ ] A warning `Alert` above "Available backups"; EN "The backup bucket did not answer: its copies are
      not shown." FR "Le bucket de sauvegarde n'a pas répondu : ses copies ne sont pas affichées."
- [ ] Commit `fix(admin): the backups screen says when the bucket did not answer`.

## Task 3: the runner records the due time and answers the history

**Files:** create `infra/ops-runner/backup-history-answer.mjs` (+ test); modify `backup-core.mjs`
(`normalizeBackupSchedule`, `writeBackupSchedule`, `readBackupHistory`), `scheduled-backup.mjs`,
`operation-runner.mjs`, `backup-history-print.mjs`, `server.mjs`, `check-infra-review.mjs`.

**Produces:**

- Schedule field `timingSince: string | null`: moves to now when `enabled`, `frequency`, `hourUtc`,
  `minuteUtc`, `dayOfWeek` or `dayOfMonth` changes, else keeps the file's; a file without it reads its
  `updatedAt`. A `timingSince` in the request body is ignored. `resume` compares it, not `updatedAt`.
- `createScheduledBackup`'s `start(slot)`; `operation.dueAt`; `missedBackupRecord().dueAt`.
- `BACKUP_HISTORY_LIMIT = 50`; `historyRecord(operation, { bucketUsed }): record` (today's fields plus
  `dueAt`, `bucketUsed`).
- `readBackupHistoryState(rootDir): { historyRead: 'ok' | 'none' | 'failed', records }`;
  `readBackupHistory` returns its `records`.
- `describeBackupHistory({ schedule, history, now, shown = 15 })`, each row with `dueAt`, `bucketUsed`.
- `backupHistoryAnswer({ schedule, history, historyRead, sets, cloudConfigured, cloudRead, running, now })`
  → `{ generatedAt, schedule, nextRunAt, historyTotal, history, historyFull, historyRead, running:
{ startedAt } | null, cloudConfigured, cloudRead, sets: [{ timestamp, vps, bucket }] }`, a place being
  `{ database, images, bytes }`.
- Route `GET /backup-history`, pinned in `check-infra-review.mjs`.

- [ ] Tests: each line above; a night retried at 07:40 keeps `dueAt` 03:00; a "keeps the last N" save
      keeps `timingSince`; no `error`, no `filename` anywhere in the answer; uploads absent.
- [ ] Boot the real `server.mjs` once on a temporary root and read the route (evidence, not a test).
- [ ] Commit `feat(ops-runner): the backup history says what was due, and is readable`.

## Task 4: the door and the run read it

**Files:** create `apps/api/src/modules/ops-agent/mask-backup-history.ts` (+ test); modify `mask.ts`
(export its small readers), `ops-agent.controller.ts` (+ test), `backups.service.ts`
(`getHistory(): Promise<Record<string, unknown>>` → `/backup-history`), `public-routes.test.ts` (15),
`route-authz.test.ts`, `ops-agent.http.test.ts`; generated `schema.ts`; `door.mjs`, `SKILL.md`,
`dashboard-snapshot.mjs`; `scripts/ops-skill*.test.mjs`.

**Produces:** `maskBackupHistory(answer): AgentBackupHistoryDto` with Task 3's shape; the run files
`backup-history.json`, `backups-after.json`, `backup-history-after.json`.

- [ ] Mask tests: a full answer passes; an unknown field, an error text, a file name never do; an
      unknown `code` is `null`; a set with a bad timestamp is dropped; times come back in `Z` form.
- [ ] `backup-history` ends `HEALTH_READS`. After `act backup` ends on a finished operation, `runAct`
      reads `backups` and `backup-history`; it saves the pair only when both answer 2xx; otherwise it notes
      the failed line and saves neither. `end done` either way. `clearRun` removes both.
- [ ] `buildSnapshot` uses the pair when both files are there, else the round's two.
- [ ] SKILL.md §3 (the read), §4 (notes: non-2xx, schedule off, `cloudRead` or `historyRead` failed),
      §7 (the second read).
- [ ] Commit `feat(ops): the agent door reads the backup history`.

## Task 5: each night's result

**Files:** create `.claude/skills/myclash-ops/dashboard-backups.mjs`,
`scripts/lib/ops-backups-fixture.mjs`, `scripts/ops-skill-dashboard-backups.test.mjs`; modify
`dashboard-snapshot.mjs`.

**Produces:** `backupNightsPart(answer)` → `{ read, readAt, historyRead, cloudRead, schedule: { enabled,
frequency, nextRunAt, keepsVps, keepsBucket, since }, kept: { vps: { sets, bytes }, bucket: { sets, bytes }
| null }, due: [row], last: result | null }`; row `{ due, result, cause, at, vps, bucket, bytes }`; `cause`
one of `failed`, `busy`, `deploy`, `not recorded`, `null`; or `{ read: 'failed' }`.

Algorithm (the tests do not determine all of it):

1. `from = schedule.timingSince ?? the first record's due`; when `historyFull`, not before the first
   record's due. A run's time is `dueAt ?? startedAt`.
2. Slots: walk `previousBackupRun(schedule, t)` back from `readAt` while `>= from`, at most 30. Before
   `from` (or all of them when the schedule is off): the scheduled records' own times, cut to the minute.
3. A run belongs to the latest due time at or before its time. A window ends at the next due time.
4. In a window, what made a whole backup, best first: the scheduled run if it succeeded; another run
   that succeeded; a whole set of no backup run (a restore's safety copy, or a lost record); a failed run
   with `bucketUsed === true` whose set is whole on the VPS.
5. Judge as the spec's table. A set of no record at all, in a window with no scheduled record, reads
   `worked`.
6. Aged out: the place holds sets and all are newer than this one; never for the bucket copy of a failed
   run.

- [ ] Tests: the spec's list, plus Review focus 1, 2, 3, 5.
- [ ] Commit `feat(ops): the snapshot says how each due backup went`.

## Task 6: the page

**Files:** `dashboard/index.html`, `dashboard/mc.css`; create
`scripts/ops-skill-dashboard-backups-page.test.mjs`.

**Produces** (calcs): `nights` (one row: `read`, `covered`, `counted`, `next`, `nextText`, `vps`,
`vpsText`, `bucket`, `bucketText`, `week`, `state`, `since`), `nightRows`, `nightsToLookAt`;
`overview.backupStatus` / `lastBackupWord` / `scheduleOff`; `nav.backups`.

- [ ] Tests: the spec's page list, plus Review focus 4 and "today's production snapshot reads as
      before".
- [ ] `WORD_TONE` gains the nine words (`running now` untoned) and `schedule off: 'warn'`.
- [ ] Local render at 1440, 1100, 420 px dark and 1440 px light; look at each.
- [ ] Commit `feat(ops): the Backups page says whether every night was covered (rulings 1601-1605)`.

## Task 7: docs, review, gates

- [ ] `ARCHITECTURE.md` §17.3, §17.4, §17.8; `docs/OPS_AGENT.md`; the register (1601-1605 and the block
      1601-1699). Folded into Tasks 3, 4 and 6's commits where the text describes that code.
- [ ] Whole-slice review by `code-architecture-reviewer`; one fix pass; falsify every guard.
- [ ] `myclash-gates` full chain; fetch, rebase, push.
- [ ] The spec's "After the build and the review (slice 5)" and "Done" lines; delete this plan.
- [ ] Write the store page only after the push; then the live check after the operator's redeploy.
