import type { MessageTree } from '../../message-tree.js';

export const common = {
  // A seat or a name not known yet: a Pool prepared before its draw (S2 part 2).
  toBeDecided: 'To be decided',
  // The line under who goes on, in a pool round's standings (S2 part 2).
  standingsCut: {
    goOn: 'Above the line: go on to round {round}',
    toUpper: 'Above the line: the Upper Pools of round {round}',
    toLower: 'Above the line: the Lower Pools of round {round}',
    notFinal: 'not final',
    someGoOn: 'some of these go on',
  },
  // A programme block whose part is not drawn yet: its time is an estimate (S4, ruling 75). Read by
  // the organiser's programme and the public timetable alike.
  programme: {
    estimated: 'Estimated',
    // A block's name, given at display in the reader's language (S4, ruling 85).
    blockNames: {
      registration: 'Registration & gear check',
      refereeMeeting: 'Referee meeting',
      lunch: 'Lunch break',
      break: 'Break',
      pools: '{tournament} — Pools',
      poolsRound: '{tournament} — Pools, round {round}',
      swiss: '{tournament} — Swiss',
      bracket: '{tournament} — Bracket',
      finals: '{tournament} — Finals',
      // The Tournament was deleted: the block keeps its phase.
      poolsAlone: 'Pools',
      swissAlone: 'Swiss',
      bracketAlone: 'Bracket',
      finalsAlone: 'Finals',
    },
  },
  // A Pool's level in a round with levels (S2 part 3), beside its name: "Pool 7 · Lower".
  poolTier: {
    upper: 'Upper',
    lower: 'Lower',
    named: '{pool} · {tier}',
  },
  // The structured failures `apiRequest` returns, mapped to a sentence by
  // failureMessage() in each app's src/lib/api-failure.ts. Here rather than in
  // one app's namespace because `common` is the one namespace every surface
  // bundles, and all three apps hit the same API.
  //
  // There is no key for a failed HTTP response: the API answers problem+json
  // and its `detail` IS the message, so a hardcoded string would be the thing
  // that stopped a backup failure from ever saying why. `common.error` is the
  // fallback for the response that gives no reason.
  apiFailure: {
    network: 'Could not reach the server. Check your connection and try again.',
    unauthenticated: 'Your session has expired, or this is not yours to see. Sign in again.',
    // Not the API refusing you — something between this device and the server
    // did, so signing in again would not help. Says to wait, because the edge
    // bans that cause this expire on their own.
    blocked: 'The connection to the server was blocked. Wait a minute, then try again.',
    // A throttled request. The API's own words for it are
    // "ThrottlerException: Too many requests" — a class name, not a sentence,
    // and it would outrank a localized fallback on a 4xx like any other
    // `detail`. This is the one refusal whose reason says less than ours.
    tooManyRequests: 'Too many requests. Wait a moment and retry.',
    // The archived-Event lock's refusal, by its code `event_archived`: nearly
    // every screen of an archived Event can receive it (ruling 234).
    eventArchived: 'This event is archived and read-only.',
    eventCompleted:
      'This event is completed. Re-open it before you regenerate or delete what was planned.',
    // The maintenance lockdown's refusal, by its code `admin_lockdown`: one
    // global check answers it on nearly every admin screen (ruling 326). It names
    // no audience: a Fighter whose save under an Event is refused reads it too
    // (ruling 348).
    adminLockdown: 'MyClash is in maintenance. Try again later.',
    // Read-only mode's refusal, by its code `read_only_mode`: one global check
    // answers it to nearly every save, on any screen (ruling 334).
    readOnlyMode: 'MyClash is in maintenance. Nothing can be saved for now. Try again later.',
    // A file over its route's limit, by its code `file_too_large` and the limit the API read
    // under: one reader answers it on every upload route (ruling 207).
    fileTooLarge: 'This file is larger than the {mb} MB limit.',
    // The database refused the request's data, by its code `database_refused`: one helper
    // answers it wherever a database call fails on a value or a constraint (rulings 1145, 1147).
    databaseRefused: 'The database refused this request. Reload the page, then try again.',
    // A bout on a piste already busy, by its code `piste_busy`, on a screen that cannot name the two.
    pisteBusy:
      'That piste is busy at that time: the match would overlap another one. Choose another time, or clear the piste first.',
    outsideDayHours:
      'That day runs from {start} to {end}, and this would run from {from} to {to}. Choose another time, or change the hours of the day in the schedule planner.',
    // A move of a bout that has started, by its code `bout_started` (ruling 1851).
    boutStarted:
      'A bout that has started keeps its piste and its time. Check the schedule: it may have changed.',
    // The file store refused an upload (its size, its type, a name taken): `storage_refused`.
    storageRefused: 'The file store refused this file. Try another file.',
    // A Fighter's delete refused by a forfeit or a bout that names her, by its code
    // (`registration_in_forfeit`, `registration_has_bouts`, ruling 1051): the delete window says it.
    registrationInForfeit:
      'This fighter is named in a forfeit, which stays in the results. Use “Withdraw” on the tournament’s tab instead, if they are not out already.',
    registrationHasBouts:
      'This fighter has bouts. Use “Unassign from” in the list, which deletes the unplayed bouts, or withdraw the fighter.',
    // An AI spending limit refused a call, by its code `ai_budget_exceeded`, said by which limit
    // (`details.limit`, rulings 1172, 1173). The organiser chat's note says the same words.
    aiBudgetExceeded: {
      key: "This call would go over your key's AI budget.",
      organization: "This call would go over the organisation's AI budget.",
      platform: "This call would go over the platform's AI budget.",
      event: "This call would go over this Event's AI cap.",
    },
  },
  cancel: 'Cancel',
  error: 'Something went wrong.',
  // Shown by both admin shells when the /me check ran out of retries. It has to
  // say "still signed in" out loud: the operator's own reflex on a broken menu
  // is to sign in again, and that is the one thing this state does NOT mean.
  identityUnverified:
    'Could not confirm your session. You are still signed in — the menu may be incomplete.',
  identityRetry: 'Try again',
  // Shown while the browser offers to put the app on the home screen (InstallAppButton).
  installApp: 'Install the app',
  // The whole screen of a landing page that could not read /me (ruling 295a).
  // It never says "signed in" or "signed out": the page does not know which.
  identityUnchecked: 'We could not check who is signed in. Try again in a moment.',
  loading: 'Loading...',
  // A page held until a sign-out made with no network is done (FinishSignOut), on every page of web-admin.
  loggingOut: 'Logging out...',
  // The shared PasswordChecklist (packages/ui): read by web-admin and web-public.
  passwordRules: {
    length: 'At least 12 characters',
    uppercase: 'At least one uppercase letter',
    lowercase: 'At least one lowercase letter',
    digit: 'At least one digit',
    special: 'At least one symbol (! ? # @ …)',
    met: '(done)',
    notMet: '(missing)',
  },
  refreshing: 'Refreshing...',
  none: 'None',
  optional: 'Optional',
  saving: 'Saving...',
  unknown: 'Unknown',
  bulkActions: 'Bulk actions',
  country: {
    clear: 'Clear country',
    noMatch: 'No country matches',
  },
  // A person whose name is blank, worded by `nameOrUnknown` (packages/ui). Never
  // their id: an organiser reads the cell aloud at the table.
  unknownName: {
    fighter: 'Unknown fighter',
    fighterWithBib: 'Unknown fighter (bib {bib})',
    referee: 'Unknown referee',
    person: 'Unknown person',
  },
  // The question of `useLeaveGuard` (packages/ui): a page with unsaved edits asks
  // before a link, a tab switch or its own Cancel leaves it.
  leaveGuard: {
    title: 'Leave without saving?',
    body: 'Your changes are not saved yet. They will be lost.',
    leave: 'Leave',
    stay: 'Stay',
  },
  // Why the QR viewfinder is empty (`cameraErrorKey` in @myclash/ui/scan): one owner for the
  // scoring desk and the FightBook scan.
  scan: {
    cameraInsecure: 'The camera is unavailable on this connection.',
    cameraDenied: 'Camera access was refused. Allow it in the browser settings for this site.',
    cameraMissing: 'This device has no camera.',
    cameraBusy: 'The camera is in use by another app.',
    cameraFailed: 'The camera could not be started.',
  },
  // The reasons a fighter picks when flagging a spar (FightBook safety report); one owner for the
  // fighter's form and the admins' list.
  fightBookFlagReason: {
    too_hard: 'Too hard / unsafe',
    equipment: 'Unsafe equipment',
    disrespect: 'Disrespectful or harassing',
    other: 'Other',
  },
  // The two files a CSV download offers (operator, 2026-10-15): French Excel splits on ";" and
  // reads "12,50" as a number; English Excel and the other apps want "," and "12.50".
  csvExport: {
    excelFrench: 'Excel (French)',
    excelFrenchHint: 'Columns split by ; · decimals as 12,50',
    standard: 'Excel (English), other apps',
    standardHint: 'Columns split by , · decimals as 12.50',
  },
  // Human phase names, keyed by the round tokens formatRoundCode emits.
  // Resolved through roundTokenLabel() in @myclash/types so the TV display,
  // the scoring pad and the bracket headers all name a round the same way —
  // and so French gets round names at all (the bracket column headers were
  // hardcoded English). The short tokens stay in the match CODE, which
  // operators announce and several parsers read back.
  round: {
    final: 'Final',
    semiFinal: 'Semi Final',
    quarterFinal: 'Quarter Final',
    // One key per size: French names these rounds by their fraction of the final.
    roundOf16: 'Round of 16',
    roundOf32: 'Round of 32',
    roundOf64: 'Round of 64',
    roundOf128: 'Round of 128',
    playIn: 'Play-in',
    bracketRound: 'Round {n}',
    swissRound: 'Swiss Round {n}',
    grandFinal: 'Grand Final',
    grandFinalReset: 'Grand Final Reset',
    losersRound: 'Losers Round {n}',
    winnersFinal: 'Winners Final',
    winnersSemiFinal: 'Winners Semi Final',
    winnersQuarterFinal: 'Winners Quarter Final',
    winnersRoundOf16: 'Winners Round of 16',
    winnersRoundOf32: 'Winners Round of 32',
    winnersRoundOf64: 'Winners Round of 64',
    winnersRoundOf128: 'Winners Round of 128',
    winnersRound: 'Winners Round {n}',
    // Bracket COLUMN headers name the whole round, not one bout. The
    // single-elim rounds inflect — "Round of 16" reads as a group in English,
    // but French says "Huitième" for one bout and "Huitièmes" for the round.
    columnFinals: 'Finals',
    columnSemiFinals: 'Semi Finals',
    columnQuarterFinals: 'Quarter Finals',
    columnRoundOf16: 'Round of 16',
    columnRoundOf32: 'Round of 32',
    columnRoundOf64: 'Round of 64',
    columnRoundOf128: 'Round of 128',
    // A bout made by hand holds no round: it is named by its phase.
    phasePool: 'Pools',
    phaseSwiss: 'Swiss',
    phaseBracket: 'Bracket',
  },
  // One word per state, per domain, on every screen (quick win X1): asked through
  // `statusLabelKey` / `statusLabel` of packages/ui, never built from the raw value.
  status: {
    match: {
      scheduled: 'Scheduled',
      running: 'Running',
      paused: 'Paused',
      completed: 'Completed',
      voided: 'Voided',
    },
    clock: {
      idle: 'Not started',
      running: 'Running',
      halted: 'Paused',
      ended: 'Ended',
    },
    event: {
      draft: 'Draft',
      published: 'Published',
      running: 'Running',
      completed: 'Completed',
      archived: 'Archived',
    },
    tournament: {
      draft: 'Draft',
      published: 'Published',
      running: 'Running',
      completed: 'Completed',
      archived: 'Archived',
    },
    registration: {
      registered: 'Registered',
      checked_in: 'Checked in',
      withdrawn: 'Withdrawn',
      disqualified: 'Disqualified',
      waitlist: 'Waiting list',
    },
    claim: {
      unclaimed: 'Unclaimed',
      guest_active: 'Guest active',
      claimed: 'Claimed',
    },
    orgRole: {
      owner: 'Owner',
      admin: 'Admin',
      editor: 'Editor',
      scorekeeper: 'Scorekeeper',
      referee: 'Referee',
      workshop_lead: 'Instructor',
      read_only: 'Read only',
    },
    staffRole: {
      scoring: 'Scoring',
      checkin: 'Check-in',
      gear: 'Gear check',
      photos: 'Photos',
    },
    swissRound: {
      pending: 'Not started',
      running: 'Running',
      completed: 'Completed',
    },
    poolState: {
      in_progress: 'In progress',
      completed: 'Completed',
    },
    aiDraft: {
      draft: 'Draft',
      ready: 'Ready',
      failed: 'Failed',
      applied: 'Applied',
      rejected: 'Rejected',
    },
    scan: {
      running: 'Running',
      completed: 'Completed',
      failed: 'Failed',
      // A budget refused the next paid call; the rankings already paid for were saved (1174).
      budgetReached: 'Stopped: budget reached',
    },
    leagueUserRole: {
      owner: 'Owner',
      admin: 'Admin',
    },
    leagueOrgRole: {
      owner: 'Owner',
      admin: 'Admin',
      member: 'Member',
    },
    leagueAttachment: {
      requested: 'Pending',
      approved: 'Approved',
      rejected: 'Rejected',
      removed: 'Removed',
    },
    refereeAssignment: {
      assigned: 'Assigned',
      pending: 'Pending',
      confirmed: 'Confirmed',
    },
    workshopSession: {
      scheduled: 'Scheduled',
      running: 'Running',
      completed: 'Completed',
      cancelled: 'Cancelled',
    },
    color: {
      red: 'Red',
      blue: 'Blue',
      green: 'Green',
      yellow: 'Yellow',
      purple: 'Purple',
      orange: 'Orange',
      black: 'Black',
      white: 'White',
      amber: 'Amber',
      violet: 'Violet',
      teal: 'Teal',
      gold: 'Gold',
      silver: 'Silver',
      bronze: 'Bronze',
      slate: 'Slate',
      grey: 'Grey',
      brown: 'Brown',
      pink: 'Pink',
    },
  },
  // A standings column's title, per stat (`standingsColumnLabel` of packages/ui, O20).
  standings: {
    score: 'Score',
    W: 'Wins',
    L: 'Losses',
    D: 'Draws',
    F: 'Forfeits',
    ptsScored: 'Points scored',
    ptsConceded: 'Points conceded',
    diff: 'Differential',
    doubles: 'Doubles',
    hitsGiven: 'Hits given',
    hitsReceived: 'Hits received',
    swissPts: 'Swiss points',
    buchholz: 'Buchholz',
    buchholzCut1: 'Buchholz −1',
    sonnebornBerger: 'Sonneborn-Berger',
    opponentWinPct: "Opponents' win %",
    headToHead: 'Head-to-head',
  },
  // The shared bracket's words (BracketView, MatchCard of packages/ui), handed in by the app.
  bracket: {
    goldSilverMatch: 'Gold & Silver Match',
    bronzeMatch: 'Bronze Match',
    summary: '{rounds}-round bracket · bout slots: {count}',
    withBronze: ' · with a bronze match',
    winnersBracket: 'Winners Bracket',
    losersBracket: 'Losers Bracket',
    finals: 'Finals',
    playIns: 'Play-ins',
    lice: 'Piste: {name}',
    referee: 'Referee',
    overrideSlot: 'Change this slot',
    // The link of a bracket card to its bout's scoring pad (organiser app).
    score: 'Score',
  },
  // The badge shown while a super-admin simulates the clock. Here because the
  // public app, the organiser live board and the display wall all show it.
  simulatedTime: {
    running: 'Simulated time: {time}',
    paused: 'Simulated time, paused: {time}',
  },
  // The target-zone bar's legend. Here because the organiser and public stats share it.
  pointDistribution: {
    segment: '{points} pt',
  },
} as const satisfies MessageTree;
