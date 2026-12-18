# Claude applies its drafts in the chat — plan

Branch `feat/mcp-event-setup` (one branch for the whole track, ruling 1050), slice S1 of
`docs/superpowers/specs/2026-12-18-mcp-event-setup-design.md`. Ruling **1045** and its amendments.

## In plain words

Today a draft tool (`draft_tournament`, `draft_pools`, `draft_bracket`, `draft_match_schedule`)
saves a draft and answers a link. The organiser opens MyClash, reads the draft and presses Apply.

After this change:

- The draft tool still saves the draft, so it stays in the Event's draft history. It answers the
  draft **in words** and a one-time `confirmation`, and **no link**.
- Claude shows the draft and asks. The person answers in the chat.
  - **Yes** → Claude calls `apply_draft` with the confirmation. The change is made, as if the
    person had pressed Apply in MyClash.
  - **No** → Claude calls `reject_draft` with it. The draft is marked rejected in the history.
- The confirmation is good for 10 minutes, for the same person and the same app, for that one
  draft as it was shown. A referee-swap confirmation cannot apply a draft, and back.
- Every protection of today's Apply stays: maintenance refuses first; drafts and their Apply
  need an organisation admin or owner; an Event that is over refuses; a draft is applied once,
  never twice (an Apply that stopped half-way never reopens, ruling 997); a schedule draft whose
  bout now overlaps another on its piste refuses before any bout moves.
- One write per Event at a time through Claude (`runOnePerEvent`), as the referee swap.
- The assistant page in MyClash and its draft history stay as they are: the in-app assistant uses
  them, and every draft from Claude shows there as applied or rejected.

## Rulings

- 1045: Claude applies its drafts from the chat after a "yes", the referee swap's way.
- 1045 amended: chat only, no link in Claude's answer.
- 1045b: a draft the person says no to is rejected by Claude (`reject_draft`).

## Code facts (recon, 2026-12-18)

- `saveDraft` (`mcp/tools/draft-gate.ts:128`) calls `deps.assistant.createDraftFromAction(...,
{ source: 'mcp', auditExtra })` and answers `{ draft: readable, link, status, teamsBreakingRules? }`.
  `draftLink` (`:118`) is the one producer of the link; `deps.domain` is read only there (and set
  in `mcp.controller.ts:57,139`).
- `DRAFT_NEXT` (`draft-gate.ts`) tells Claude to give the link; every draft tool's description
  ends with it.
- `OrganizerAIAssistantService.applyDraft(eventId, draftId, actorUserId)` (`:442`): reads the
  draft, `assertDraftAccess` (org **admin**, `:955`), `closedReason`, status `ready`, form checks,
  `validateActions`, `assertPlacementsFit` (409 `schedule_collision`), then `claimDraft` (matches
  status AND the `updated_at` it read, `:602-625`), the actions, `markApplyFailed` on a throw, an
  audit row `event.ai_assistant_draft_applied` with `source`.
- Reject is `updateDraft(eventId, draftId, actorUserId, { status: 'rejected' })` (`:393`): it
  writes only where the draft is still open and not claimed (`.in('status', OPEN_STATUSES)`,
  `.is('applied_at', null)`), else `draftClosed`.
- The draft view carries `id` and `updatedAt` (`:1046`).
- `write-confirmation.ts`: AES-256-GCM sealed token, HKDF key, 10 min, payload pinned to
  `sub` (person) and `cid` (app); its schema is the referee swap's only (`.strict()`).
- `apply-referee-assignment.ts`: maintenance first, opens the token, reads state from the
  database (never from the token), `runOnePerEvent(eventId, …)`, answers `{ result: 'Done', … }`,
  refusals in words (`STALE` for a bad token).

## Tasks

### Task 1 — two kinds of confirmation (one commit)

- `write-confirmation.ts`: the payload becomes a union on `kind`: `'referee'` (today's fields)
  and `'draft'` (`draftId`, `eventId`, `updatedAt`). `openConfirmation(key, token, caller, now,
kind)` answers null when the kind differs. The two referee tools pass `'referee'`.
- Tests: a draft token refused by the referee apply and back; expiry; another person; another
  app; a tampered token. Falsify: drop the kind check → the cross-use test goes red.

### Task 2 — Apply and Reject know what was shown (one commit)

`OrganizerAIAssistantService`:

- `applyDraft(eventId, draftId, actorUserId, opts?: { expectedUpdatedAt?: string; auditExtra?:
Record<string, unknown> })`. When `expectedUpdatedAt` is given and the draft read differs, it
  refuses with `draftClosed('This draft changed since it was shown. Show it again.')` before any
  claim. `auditExtra` is merged into the applied audit row (as `createDraftFromAction` does).
- `updateDraft` (the reject) takes the same `expectedUpdatedAt` check, and its write also matches
  `.eq('updated_at', expected)` when given (today the write does not, `service.ts:420-430`).
- A new service method (or a `createDraftFromAction` option) used by Claude's draft tools only:
  before saving a `source: 'mcp'` draft, mark rejected the same person's older open `source:
'mcp'` drafts of the same draft type at that Event (design §4b "supersedes"), with an audit row.
- The page's calls pass nothing: no change for them.
- Tests: a changed draft refuses and writes nothing (no claim); the audit row carries the extra;
  without options, behaviour as today. Falsify: drop the check → red.

### Task 3 — the chat apply in Claude (one commit, or two if it grows)

- `saveDraft` answers `{ draft, status, confirmation, expiresAt, teamsBreakingRules?, note? }`,
  no `link`. The confirmation seals `{ kind: 'draft', draftId, eventId, updatedAt }`. A draft the
  shape check marks failed still answers a refusal, with no confirmation.
- `DRAFT_NEXT` says: tell the person what the draft does, in words, and ask; on yes call
  `apply_draft` with the `confirmation`, on no call `reject_draft` with it; never call either
  without the person's answer.
- `apply_draft({ confirmation })`: maintenance first; the token (bad, stale, other person or
  app → the one `STALE`-style sentence); the app name read before the write window;
  `runOnePerEvent(eventId, …)`: the Event by id through the public Event gate, an Event that is
  over refuses; then `applyDraft(eventId, draftId, userId, { expectedUpdatedAt, auditExtra:
{ via: 'mcp', clientId, clientName } })`. Answers `{ result: 'Done', draft: readable }` (the
  draft's words, no id). Refusals are an ALLOW-LIST: `draft_closed`, the changed-since-shown
  refusal, `schedule_collision`, the admin 403, and the shape/validation errors raised before the
  claim. Every other exception, an owner's `BadRequestException` after the claim included (some
  name ids: `phases.service.ts:942`, `registration-authz.ts:93`), is the generic failure. A test
  feeds an owner message holding a uuid and proves it never reaches the answer.
  `applyDraft` reads no Event status: the tool re-reads the Event (`isOver`, archived included)
  inside `runOnePerEvent` before calling it.
  Annotations: `readOnlyHint: false, destructiveHint: true, idempotentHint: false`.
- `reject_draft({ confirmation })`: the same order, then `updateDraft(…, { status: 'rejected' },
expectedUpdatedAt)`. Answers `{ result: 'Rejected' }`. `destructiveHint: false`.
- Orphans: `draftLink` goes. `deps.domain` STAYS (slice S2 answers the guide's public address
  from it); if it has no reader left after this slice, keep it anyway and say so in the report.
- `MCP_SERVER_VERSION` → next minor.
- Tests: each refusal (maintenance first and nothing read; bad token; over; closed; changed;
  collision; not admin); the happy path's call arguments; `runOnePerEvent` holds both tools;
  `expectNoRawIds` on every answer; the HTTP test lists the two tools with their annotations;
  read-only mode refuses both (ruling 985). Falsify each guard.

### Task 4 — docs (one commit)

- `docs/ARCHITECTURE.md` §28.5d (the draft tools: chat apply, no link, the two tools, the
  confirmation kinds) and §26.4 where it names Claude's link. The closing commit deletes this plan.

## Out of scope

- The in-app assistant page and its own Apply / Reject: unchanged.
- New write tools (registrations, edits, the MyClash help tool): the next track (ruling 1046).

## Verification

`gates-select.sh` between commits; the full chain once before landing; landing as ruling 1013
(merge `origin/main`, gates, push `HEAD:main` fast-forward, read CI, delete branch and worktree).
The browser suite runs if a web workspace changes (it should not).
