import type { MessageTree } from '../../message-tree.js';

export const scoring = {
  scoreboard: {
    loading: 'Loading scoreboard…',
    loadError: 'Could not load scoreboard data ({status}).',
    swapSides: '⇄ Swap sides',
    fullscreen: 'Fullscreen',
    exitFullscreen: 'Exit fullscreen',
    matchEnded: 'Match ended',
    nextMatchIn: 'Next match in {seconds}…',
    lastMatchOnLice: 'Last match on this piste',
  },
  login: {
    checkEmailTitle: 'Check your email',
    checkEmailPrefix: 'We sent a login link to',
    checkEmailSuffix: 'Click it to access your piste assignments.',
    linkExpires: 'The link expires in 1 hour.',
    title: 'MyClash Staff',
    staffAccess: 'Staff access',
    emailAddress: 'Email address',
    emailPlaceholder: 'you@example.com',
    sending: 'Sending...',
    sendLoginLink: 'Send login link',
    localStaffAccess: 'Local staff account',
    eventIdentifier: 'Event code',
    eventIdentifierPlaceholder: 'fal-2026',
    username: 'Username',
    pin: 'PIN',
    signInWithPin: 'Sign in with PIN',
    signingIn: 'Signing in...',
    localLoginError: 'Could not sign in with this event, username, and PIN.',
    // One sentence per cause (quick win S1): each asks something else of the volunteer.
    errors: {
      noEvent: 'Choose your event first.',
      wrongPin: 'Wrong username or PIN. Check both and try again.',
      tooManyTries:
        'Too many tries for this account. Do not type the PIN again: wait, up to one hour, or ask an organiser.',
      eventNotFound: 'This event was not found. Check the event code, or ask an organiser.',
      closed: 'This account or this event is closed for staff sign-in. Ask an organiser.',
      serverFault: 'The server has a problem. Your PIN was not checked. Try again in a minute.',
      emailRefused: 'This email address was refused. Check it and try again.',
      linkNotSent: 'The login link was not sent. Try again in a minute.',
      tooManyLinks:
        'Too many login links were asked for from this place. Wait, up to one hour, before you ask again.',
    },
    // The email form: whose it is, and the way back from "check your email".
    accountAccess: 'MyClash account',
    accountAccessHint:
      'For organisers. The link opens the organisers’ app. A volunteer signs in with the PIN, above.',
    useAnotherAddress: 'Use another address',
    // Hits the tablet still holds, said where a session that ended lands.
    unsentOne:
      'This tablet holds 1 entry that was not sent. It is sent once you sign in and open a match. If the event is over, tell an organiser.',
    unsentMany:
      'This tablet holds {count} entries that were not sent. They are sent once you sign in and open a match. If the event is over, tell an organiser.',
    picker: {
      label: 'Event',
      tabsLabel: 'Which events to show',
      live: 'Live now',
      upcoming: 'Upcoming',
      ended: 'Ended',
      loading: 'Finding events...',
      empty: 'No events are set up for staff sign-in yet. Type the event code instead.',
      emptyTab: 'Nothing here — check the other tab.',
      lastUsed: 'Last used',
      noDate: 'No date',
      badgeTest: 'Test',
      badgeClub: 'Club',
      badgeDraft: 'Draft',
    },
  },
  banner: {
    // Moved out of `lice` when the sign-out button did: it is every staff
    // screen's now, not the Lice picker's.
    logout: 'Log out',
    logoutConfirm: 'Log out?',
    logoutCancel: 'Stay',
  },
  access: {
    wrongRoleTitle: 'Wrong account for this screen',
    wrongRoleBody:
      'This staff account is set up for a different job, so nothing here will save. Go to the screen it does work, or sign in with the right account.',
    wrongRoleAction: 'Go to my screen',
  },
  desk: {
    title: 'Check-in',
    searchPlaceholder: 'Search a name',
    loading: 'Loading...',
    noResults: 'No one matches that name.',
    noClub: 'No club',
    markArrived: 'Arrived',
    notArrived: 'Not arrived',
    undo: 'Undo',
    // A person whose arrival is from an earlier day of the Event (ruling 547).
    arrivedToday: 'Arrived today',
    tabAll: 'All',
    tabArrived: 'Arrived',
    tabNotArrived: 'Not arrived',
    tabsLabel: 'Filter the roster',
    // The QR lane's way back. Still needed after the missing-at-risk screen
    // became a tab — that screen was not this key's only caller.
    backToDesk: 'Desk',
    // Shared by both desks — the gear table already reads this group for the
    // search box, the loading line and the no-results line.
    noResultsInTab: 'Nobody on this tab matches that name — {count} elsewhere.',
    showAllMatches: 'Show all matches',
    truncated: 'Showing the first {count} fighters. This event is larger than one screen holds.',
    everyoneArrived: 'Everyone has arrived.',
    notScheduled: 'Not scheduled yet',
    actionError: 'That did not save. Try again.',
    loadError: 'The list of people could not be loaded.',
  },
  drill: {
    start: 'Practice going offline',
    explain:
      'Runs a two-minute drill where this tablet sends no entry of a match, so you meet the offline screen before it matters. Hits, cards, and clock, round and extra-time presses are queued for real and are sent when it ends. A correction that needs the server gets "no connection".',
    blocked: 'Finish syncing first — a drill on top of a real problem is impossible to read.',
    banner: 'Offline drill — {seconds}s left. Entries are queued, not lost.',
    end: 'End drill',
  },
  // Two tablets on one piste (ruling 953).
  otherTablet:
    'Another tablet is scoring this piste. Keep one tablet per piste: a clock press may go to Review.',
  // The referee's call to the control room (ruling 952).
  call: {
    button: 'Call',
    buttonLabel: 'Call the control room',
    title: 'Call the control room',
    intro: 'The organisers see your call on their live control room until one of them answers it.',
    reason: { medic: 'Medic', head_ref: 'Head referee', dispute: 'Dispute' },
    sending: 'Calling…',
    close: 'Close',
    outcome: {
      sent: 'Called. The control room sees your call.',
      offline: 'Not sent: no network. Call by voice or by phone.',
      refused: 'Not sent: the server refused the call. Call by voice or by phone.',
    },
  },
  scan: {
    undone: 'Undone',
    open: 'Scan QR',
    title: 'Scan pass',
    waiting: 'Point the camera at a pass. Scans stack up here.',
    viewfinderLabel: 'Camera viewfinder',
    useSearch: 'Search by name instead',
    cameraFallback: 'Name search still works — nothing depends on the camera.',
    errorUnknown: 'That pass is not for this event.',
    errorExpired: 'That pass has expired.',
    errorForbidden: 'This account cannot work the desk.',
    errorOffline: 'Offline — that scan was not saved.',
    errorMaintenance: 'MyClash is in maintenance — that scan was not saved. Try again in a moment.',
    errorFailed: 'That scan failed. Try again.',
  },
  gear: {
    saving: 'Saving…',
    title: 'Gear check',
    tabAll: 'All',
    tabUnchecked: 'To check',
    tabPass: 'Pass',
    tabConditional: 'Conditional',
    tabFail: 'Fail',
    tabsLabel: 'Filter the roster',
    standingUnchecked: 'To check',
    standingPass: 'Pass',
    standingConditional: 'Conditional',
    standingFail: 'Fail',
    notChecked: 'Not checked',
    resultPass: 'Pass',
    resultFail: 'Fail',
    resultConditional: 'Conditional',
    recheck: 'Re-check',
    conditionalPrompt: 'Conditional — what must be fixed? (required)',
    saveConditional: 'Save conditional',
    cancel: 'Cancel',
    noWeapons: 'No weapon resolved for this fighter — check their tournament entries.',
    padLabel: 'Gear',
    // A team side of the pad's gear line (rulings 1113, 1136).
    reserveName: '{name} (Reserve)',
    noNamesYet: '{team} · no names yet',
  },
  photos: {
    title: 'Photos',
    refresh: 'Refresh',
    tabsLabel: 'Photo queue',
    waiting: 'Waiting ({count})',
    all: 'All',
    emptyWaiting: 'No photo is waiting.',
    empty: 'No photo yet.',
    approve: 'Approve',
    approved: 'Approved',
    delete: 'Delete',
    cancel: 'Cancel',
    deleteTitle: 'Delete this photo?',
    deleteDescription: 'It is removed for everyone, with its image. This cannot be undone.',
    alreadyDeleted: 'This photo was already deleted.',
    eventClosed: 'This event is archived: its photos can no longer be moderated here.',
    noName: 'No name',
    photoAlt: 'A photo sent to the event',
    imageUnavailable: 'Image unavailable',
    loadMore: 'Load more',
    reported: 'Reported ({count})',
    emptyReported: 'No photo is reported.',
    reportCount: 'Reports: {count}',
    reportComments: 'Comments from the reports',
    keep: 'Keep',
    loadError: 'Could not load the photos. Check the connection and refresh.',
    actionError: 'That did not save. Refresh and try again.',
  },
  // "Match actions": points the head referee adds or takes by hand (ruling 2054).
  scoreCorrection: {
    title: 'Correct the score',
    hint: 'Adds points to one side, or takes some. It is never counted as a hit.',
    fewer: 'One point fewer',
    more: 'One point more',
    preview: '{name}: {from} → {to}',
    confirm: 'Correct the score',
    offline: 'A correction made now is kept on this tablet and sent when the connection is back.',
    notStarted: 'The match is not started: there is no score to correct yet.',
    recordHolds:
      'A forfeit or a decision holds this match. Re-open match cancels a decision. For a forfeit, ask an organiser.',
    wiped: 'The double-hit limit set both scores to zero. A correction would change nothing.',
    alreadySaved:
      'The correction before this one did reach the server: it is in the score. Correct the score again only if it is still wrong.',
    closedRound:
      'This correction would change who won a round that is closed, so it was not applied. The head referee can decide the winner of the match below.',
    endedOffline: 'The match has ended: correcting its score needs the connection.',
    endedWaits:
      'This tablet still holds entries of this match. They must reach the server before the score is corrected.',
  },
  // "Match actions": the head referee says who wins (rulings 2055, 2056).
  decision: {
    title: 'Decide the winner',
    hint: 'For the head referee. The score stays {red}–{blue}. The match ends, and the organisers are told.',
    winner: 'Winner',
    reason: 'Reason (required)',
    confirm: '{name} wins',
    askTitle: 'Decide the winner?',
    askBody:
      '{name} wins this match by decision of the head referee. The score stays {red}–{blue}, and the match ends.',
    entriesWait:
      'This tablet still holds entries of this match that did not reach the server. Send them, or clear them in the refused hits, then decide.',
    notStarted: 'The match is not started: there is nothing to decide yet.',
    recordHolds: 'A forfeit or a decision already gives the result of this match.',
    offline: 'Deciding the winner needs the connection.',
    failed: 'The decision could not be recorded. Try again.',
    reopenTitle: 'Re-open this match?',
    undoneByReopen:
      'The result of this match was decided by hand. Re-opening the match cancels it. If the table decided the winner, the organisers are told.',
    undoneByReset:
      'The result of this match was decided by hand. A reset cancels it. If the table decided the winner, the organisers are told.',
  },
  quarantine: {
    title: 'Hits the server refused',
    intro:
      'These were scored on this tablet but the server would not accept them. They are held here, not lost. Retry once the cause is cleared, or discard one you have already re-entered by hand.',
    empty: 'Nothing is being held.',
    retry: 'Retry',
    discard: 'Discard',
    discardTitle: 'Discard this hit?',
    discardBody:
      'This permanently deletes a hit a referee scored. Only do this if you have already re-entered it by hand — otherwise it will never reach the results. The entries of its match that wait behind it are then sent without it.',
    discardConfirm: 'Discard permanently',
    typeClean: 'Clean hit',
    typeAfterblow: 'Afterblow',
    typeDouble: 'Double',
    typeNoExchange: 'No exchange',
    typePenalty: 'Penalty',
    typeProtest: 'Protest',
    typeCorrection: 'Score correction',
    correctionFor: '{who} {points}',
    correctionLaterBout:
      'A later match was already fought from this result, so the server did not accept this score correction. Discard it, then ask an organiser.',
    correctionRecordHolds:
      'A forfeit or a decision holds this match, so the server did not accept this score correction. Re-open match cancels a decision; for a forfeit, ask an organiser. Then retry, or discard it.',
    discardCorrectionTitle: 'Discard this score correction?',
    discardCorrectionBody:
      'This deletes a score correction the head referee asked for. It never reaches the results. The entries of its match that wait behind it are then sent without it.',
    typeUnknown: 'Queued entry',
    // `{who}` is the Fighter's name, or "Fighter 1" on a row saved with no name.
    scored: '{who} scored {points}',
    scoredAfterblow: '{who} scored {points}, the afterblow {afterblow}',
    cardAgainst: 'Against {who}',
    protestBy: 'Protest by {who}',
    eventOver:
      'This event is over, so the server did not accept this entry. It is held here, not lost. Ask an organiser.',
    notAllowed:
      'This tablet is not allowed to score this bout, so the server did not accept this entry. It is held here, not lost. Ask an organiser, then retry.',
    scoredBeforeReset:
      'This entry was scored before the bout was reset, so the server did not accept it. It belongs to the fight that was cancelled. Discard it; if it still counts, enter it again by hand.',
    boutNotStarted:
      'This bout is not started, or it was reset after this entry. It is held here, not lost. Start the bout and retry, or discard it.',
    boutLocked:
      'This bout is locked, so the server did not accept this entry. It is held here, not lost. Reopen the bout, then retry.',
    // A clock press the server refused (the offline bout, rulings 11 to 14).
    typePressStart: 'Clock: Start',
    typePressHalt: 'Clock: Pause',
    typePressResume: 'Clock: Resume',
    typePressEnd: 'Clock: End match',
    pressWaitingOne: '1 entry of this match waits behind it.',
    pressWaitingMany: '{count} entries of this match wait behind it.',
    pressBoutCompleted:
      'This match is completed, so the server did not apply this clock press. A clock press sent late does not re-open a match. Discard it.',
    pressOutOfOrder:
      'The clock of this match was not in the state this press needs: it was moved from somewhere else. Discard it, then check the clock.',
    pressTooOld:
      'This clock press was made more than a day before it was sent, so the server did not apply it. Discard it.',
    pressBeforeReopen:
      'This clock press was made before the match was put back in play, so the server did not apply it. Discard it, then check the clock.',
    // A round press the server refused (the offline bout, slice 4b).
    typeRoundAdvance: 'Start round {round}',
    typeRoundEnd: 'End round {round}',
    roundNotWaiting:
      'The server is not waiting for this round to start: for the server the round before it is not finished, or another round is in play. Check the score and the round with the table, then retry it or discard it.',
    roundNotOpen:
      'This round is not the round in play on the server, so the server did not end it. Check the round with the table, then retry it or discard it.',
    roundBoutCompleted:
      'This match is completed, so the server did not apply this round action. A round action sent late does not re-open a match. Discard it.',
    roundTooOld:
      'This round action was made more than a day before it was sent, so the server did not apply it. Discard it.',
    roundBeforeReset:
      'This round action was made before the match was reset, so the server did not apply it. It belongs to the fight that was cancelled. Discard it.',
    roundBeforeReopen:
      'This round action was made before the match was put back in play, so the server did not apply it. Discard it, then check the round with the table.',
    // "Duel lost" the server refused (slice 6, call 11): not a series of duels, or nobody in the extra duel.
    // Both are permanent: a resend gets the same answer, so the row is discarded (no Retry).
    duelLostNotDuels:
      'This bout is not a series of duels, so the server did not apply this round action. Discard it, then check the bout with an organiser.',
    duelLostBothExtra:
      'The extra duel cannot end with nobody, so the server did not apply this round action. Discard it. Each team picks a Fighter, or an organiser records a forfeit.',
    discardRoundTitle: 'Discard this round action?',
    discardRoundBody:
      'The round action is deleted. The entries of this match that wait behind it are then sent, and the server counts them in the round it has in play.',
    // A step of a level match the server refused: extra time, sudden death (the offline bout, slice 5).
    levelNotLevel:
      'For the server the scores of this match are not level, so it did not apply this step. Discard it, then check the score with the table.',
    levelStepNotPending:
      'The server does not wait for this step: for the server the match has no such step to play, or is at another one. Discard it, then check the clock with the table.',
    levelTimeNotFinished:
      'For the server the time of this match was not finished at this press, so it did not apply this step. Discard it, then check the clock.',
    levelNotApplied:
      'The server did not apply this step: the match was ended, reset, corrected or moved on meanwhile. Discard it, then check the match with the table.',
    // "End match" or "End round" the server refused because the scores were level.
    endLevel:
      'For the server the scores were level at this press, so it did not end. Discard it, then check the score with the table.',
    discardLevelTitle: 'Discard this step?',
    discardLevelBody:
      'The extra time or sudden death step is deleted. The entries of this match that wait behind it are then sent.',
    discardProtestTitle: 'Discard this protest?',
    discardProtestBody:
      'This permanently deletes a protest recorded on this tablet. It will never reach the history of its match. The entries of its match that wait behind it are then sent without it.',
    discardPressTitle: 'Discard this clock press?',
    discardPressBody:
      'The clock press is deleted. The entries of this match that wait behind it are then sent without it.',
    // Every entry of one match at once: the refused ones and the ones that wait behind them.
    discardBout: 'Discard all of this match',
    discardBoutTitle: 'Discard the {count} entries of this match?',
    discardBoutBody:
      'This permanently deletes from this tablet the {count} entries of this match it still holds: the ones the server refused and the ones that wait behind them. None of them is sent, and none will reach the results. Only do this if you have already entered them again by hand, or if they must not count.',
  },
  lice: {
    loadingMatch: 'Loading match...',
    loadingAssignments: 'Loading your assignments...',
    loadAssignmentsError: 'Failed to load assignments. Check your connection.',
    retry: 'Retry',
    noAssignedTitle: 'No piste assigned',
    noAssignedDescription:
      'You have no piste assignments for today. Ask the organizer to assign you to a piste.',
    yourLices: 'Your pistes',
    selectLice: 'Select a piste to start scoring',
    live: 'LIVE',
    online: 'ONLINE',
    offlineQueued: 'OFFLINE - exchanges queued locally',
    maintenanceQueued: 'MAINTENANCE - exchanges kept on this tablet',
    syncing: 'SYNCING',
    syncError: 'SYNC ERROR',
    // Distinct from syncError on purpose: "sync error" reads as a connection
    // problem that will clear itself, and this one never will until the
    // operator retries. `{plural}` is filled by the caller (see voidedHidden).
    // A refused hit or card stops the rows of its match behind it, as a press does.
    hitsRefused: '{count} HIT{plural} NOT RECORDED - THE REST OF THE MATCH WAITS. OPEN REVIEW',
    // A refused clock press stops the rows of its match behind it.
    pressRefused: 'A CLOCK PRESS WAS REFUSED - ITS MATCH WAITS. REVIEW IT',
    // Said after one of the two lines above when there is no network either.
    noConnectionToo: 'NO CONNECTION',
    maintenanceToo: 'MAINTENANCE',
    // The server answered 401: nothing is refused, the queue waits (ruling 241).
    sessionEnded:
      'SESSION ENDED - ENTRIES NOT SENT. SIGN IN AGAIN. IF THE EVENT IS OVER, TELL AN ORGANISER',
    // The server refused a queued hit for WHO sends it: the queue waits (rulings 244, 245).
    accountCannotScore:
      'THE ACCOUNT SIGNED IN ON THIS TABLET HAS NO SCORING ROLE FOR THIS EVENT - ENTRIES NOT SENT. SIGN IT OUT, OR TELL AN ORGANISER',
    pinDisabled: "THIS TABLET'S STAFF ACCOUNT IS DISABLED - ENTRIES NOT SENT. TELL AN ORGANISER",
    pinRoleCannotScore:
      "THIS TABLET'S STAFF ACCOUNT HAS A ROLE THAT CANNOT SCORE - ENTRIES NOT SENT. TELL AN ORGANISER",
    // The same three with no hit queued: a press sent at once was refused (ruling 311).
    accountCannotScoreNoHits:
      'THE ACCOUNT SIGNED IN ON THIS TABLET HAS NO SCORING ROLE FOR THIS EVENT. SIGN IT OUT, OR TELL AN ORGANISER',
    pinDisabledNoHits: "THIS TABLET'S STAFF ACCOUNT IS DISABLED. TELL AN ORGANISER",
    pinRoleCannotScoreNoHits:
      "THIS TABLET'S STAFF ACCOUNT HAS A ROLE THAT CANNOT SCORE. TELL AN ORGANISER",
    signAccountOut: 'Sign that account out',
    // One login serves every MyClash site of the browser (ruling 312).
    signAccountOutConfirmTitle: 'Sign this account out?',
    signAccountOutConfirmBody:
      'This signs the account out of every MyClash site on this tablet. A PIN session on this tablet stays open.',
    signAccountOutConfirm: 'Sign out',
    reviewRefused: 'Review',
    backToMatchList: 'Back to match list',
    red: 'Fighter 1',
    blue: 'Fighter 2',
    vs: 'vs',
    noMatchTitle: 'No match in progress',
    noMatchDescription: 'Waiting for the organizer to assign a match to this piste.',
    externalDisplay: 'External display',
    matchActions: 'Match actions',
    nextMatchLabel: 'NEXT',
    previousMatchLabel: 'PREVIOUS',
    // The button of the bout screen's header that opens the two tiles above.
    neighbourBouts: 'Previous / next',
    noNextMatch: 'No next match',
    listFailed: 'The matches of this piste could not be loaded.',
    listUnreachable:
      'No connection. The matches of this piste are not loaded yet. They load when the network is back.',
    // The server cannot be reached and the tablet holds the list of an earlier read.
    listFromTablet:
      'No connection. This is the list as this tablet read it on {when}. It may be behind.',
    allMatches: 'All matches on this piste ({count})',
    allMatchesEmpty: 'No match on this piste yet.',
    refereeLabel: 'Referee',
    poolsSection: 'Pools',
    // The pad's Pool list, under each pool round's title (S2 part 2).
    poolRound: 'Round {round}',
    bracketSection: 'Bracket',
    poolMatchesOnLice: '{onLice} of {total} matches on this piste',
    poolReferees: 'Referees',
    // Heading for matches whose phase carries no tournament. They are kept
    // rather than hidden — a bout the operator must still score.
    otherMatches: 'Other matches',
    poolTable: {
      round: 'Round',
      scoreRed: 'Score F1',
      scoreBlue: 'Score F2',
      lice: 'Piste',
      status: 'Status',
    },
    poolsEmpty: 'No pools for this tournament.',
    bracketEmpty: 'No bracket for this tournament yet.',
    standingsEmpty: 'No results yet.',
    standingsRank: '#',
    standingsFighter: 'Fighter',
    contextLoading: 'Loading...',
    contextLoadError: 'Could not load. Tap to retry.',
    eventsHeader: 'Exchange history',
    historyUnread: 'The history of this match could not be loaded.',
    exchangesCount: 'Exchanges: {count}',
    // The bar at the foot of the pad: the newest entry, and what the last undo took back.
    lastEntry: 'Last: {entry}',
    noEntryYet: 'Nothing entered yet',
    tookBack: 'Taken back: {entry}',
    // Another tablet scored it a moment ago: this screen has no words for it.
    tookBackUnnamed: 'One entry taken back',
    // A row the referee scored that is still queued on the tablet. Kept short:
    // it sits inline on a 380px column beside the fighter name and the delta.
    pending: 'queued',
    pendingHint: 'Recorded on this tablet — waiting to reach the server.',
    // Shown under the score when part of it is still on the tablet. Named
    // "provisional" rather than "offline": the hits are real and recorded, it
    // is only the server that has not seen them yet.
    provisionalScore: 'includes {delta} not yet sent',
    // The tablet's own store refused the write. Covers a hit, a double and a
    // no-exchange: the same press path writes all three.
    hitNotSaved: 'Not saved on this tablet. Tap it again.',
    // Two different admissions, and they are not interchangeable. "Included"
    // means the pad worked out what the card costs and put it in the number
    // above — which is often nothing, because a yellow is worth zero points
    // under the built-in rulebook, and the referee still needs to see the
    // tablet heard them. "Not counted yet" means the pad could NOT work it out.
    provisionalCardIncluded: '{count} queued card included',
    provisionalCardExcluded: '{count} queued card not counted yet',
    cleanHitsHeader: 'Clean hit',
    pointsLabel: 'Points',
    point: 'point',
    points: 'points',
    afterblowHeader: 'Afterblow',
    // Opens the whole penalty list in the place of a fighter's hits; then the way back.
    penaltyButton: 'Penalty',
    backToHits: 'Back to hits',
    penaltySearch: 'Search penalties',
    penaltiesNone: 'No penalty entries configured.',
    penaltiesUnread: 'The penalty list could not be loaded.',
    penaltiesNoMatch: 'No penalty matches "{query}".',
    directCardSection: 'Direct card',
    directCardReason: 'Reason for direct card',
    directCardConfirmTitle: 'Issue this card?',
    directCardConfirmBody: 'Logs a sanction for {fighter}.',
    directCardConfirm: 'Issue card',
    listCardConfirmBody: '{card} card for {fighter}: {penalty}.',
    directCardOffline:
      'A card given now is kept on this tablet and sent when the connection is back.',
    keysHint: 'Keys: Space starts or pauses the clock · D double · U undo last entry',
    doublesCaption: 'Doubles',
    doublesCaptionRound: 'Doubles, this round',
    doubleLimitTooltip: 'Doubles so far, and the limit of the match',
    doubleLimitTooltipRound: 'Doubles so far in this round, and the limit of a round',
    cardCounterTooltip: '{card} cards for {fighter}',
    eventRowClean: 'Clean hit',
    eventRowDouble: 'Double',
    eventRowNoExchange: 'No exchange',
    eventRowCorrection: 'Score correction',
    eventRowProtest: 'Protest {n}',
    undoneProtest: '{protest} by {fighter}',
    protestButtonLabel: 'Record a protest by {fighter} ({count} so far)',
    protestsChipTooltip: 'Protests by {fighter}',
    protestOfferTitle: 'Protest limit passed',
    protestOfferBody: 'Give {penalty} ({card}) to {fighter}?',
    protestOfferConfirm: 'Give the card',
  },
  match: {
    unavailableTitle: 'Match unavailable',
    unavailableBody: 'This match could not be loaded — it may have been deleted or rescheduled.',
    // No read reached the server: nothing is known of the match, so nothing is guessed.
    notLoadedTitle: 'Match not loaded yet',
    notLoadedBody: 'The server does not answer. The match opens by itself as soon as it does.',
    // The server cannot be reached and the tablet holds a copy of the match.
    fromTablet:
      'No connection. This is the match as this tablet read it on {when}. The score, the hits and the cards are from that read, and may be behind. What you press now, the clock included, is kept and sent later.',
    scoreUnconfirmed: 'not confirmed',
    reopen: 'Reopen match',
    reopening: 'Reopening...',
    unlockFailed: 'Could not reopen this match.',
    // The scoring buttons were seeded from the tablet, not confirmed with the
    // server. Said out loud because the state this replaced was the federal
    // default arming itself silently — and a wrong button is invisible.
    configFromCache: '⚠ Scoring rules loaded from this tablet — not confirmed with the server.',
  },
  corrections: {
    onlineOnly: 'Online required',
    locked: 'Locked',
    matchLocked: 'This match is locked. Staff scoring and corrections are disabled.',
    actionFailed: 'Correction failed.',
    defaultReason: 'Scorekeeper correction',
    clearLastExchange: 'Undo last entry',
    clearLastFailed: 'Could not undo the last entry.',
    clearLastReason: 'Last entry undone on the scoring pad',
    blackCardUndoRefused:
      'This black card can no longer be undone from the pad. Tell the organiser.',
    earlierUndoRefused: 'An earlier undo was refused by the server. The entry is back on the list.',
    // The undos the tablet wrote down and did not carry out (rulings 364 to 366).
    earlierUndosRefused:
      '{count} earlier undos were refused by the server. The entries are back on the list.',
    // Nobody asked the server about these: the tablet does not know what it holds.
    earlierUndoNotSent:
      'An earlier undo could not be sent. Check the list: the entry may be on it again.',
    earlierUndosNotSent:
      '{count} earlier undos could not be sent. Check the list: the entries may be on it again.',
    earlierUndoBoutEnded:
      'An earlier undo was not sent: the bout has ended. The entry is back on the list. Correct it if it is still wrong.',
    earlierUndosBoutEnded:
      '{count} earlier undos were not sent: the bout has ended. The entries are back on the list. Correct them if they are still wrong.',
    clearLastSentForReview:
      'The Event is over: your correction was sent for review. The exchange stays until it is approved.',
    swapColor: 'Swap fighter color',
    swapWaitsForHits:
      'The colours were not swapped: this tablet still holds a hit or a lost duel of this bout that the server does not have. Wait until it is sent, or settle it in Review.',
    swapSide: 'Swap fighter side',
    resetMatch: 'Reset match',
    adjustSeconds: 'Seconds to adjust',
    addTime: 'Add time',
    subtractTime: 'Subtract time',
    selectExchange: 'Select an exchange',
    editAsNoExchange: 'Edit as no exchange',
    rewriteConfirmTitle: 'Replace this entry with "no exchange"?',
    rewriteConfirmBody:
      'The entry {entry} is voided, and a "no exchange" takes its place. Its points no longer count.',
    reason: 'Correction reason',
    resetConfirmation: 'Type RESET MATCH to reset',
    resetPhraseMissing:
      'Type the two words RESET MATCH to make the button work. Capitals do not matter.',
    dependentsBlockedOne:
      'A later bout has already been fought. Only an organiser can undo this — ask one.',
    dependentsBlockedMany:
      '{count} later bouts have already been fought. Only an organiser can undo this — ask one.',
    forfeitBlocked:
      'This bout ended in a forfeit that took the fighter out of the tournament, or the fighter is out of it now. An organiser has to cancel that forfeit first.',
    swissRoundAhead:
      'The next Swiss round has already been drawn from this result. Only an organiser can undo it now.',
    organiserOnly: 'Only an organiser can do this. Ask one for help.',
    // A tap answered 401: the pad leaves for its sign-in screen (ruling 342).
    sessionEnded: 'Your session has ended. Sign in again.',
    offlineRefusal: 'No connection. This needs the network — try again once you are back online.',
    maintenanceRefusal:
      'MyClash is in maintenance. This cannot be saved for now — try again in a moment.',
    laterBoutFought:
      'A later bout was already fought from this result. This correction would change who won, so it was not applied.',
    leavesBoutLevel:
      'This correction would leave the bout level, and its rules do not allow a draw. It was not applied.',
    closedRoundResult:
      'This correction would change who won a round that is closed. Later rounds were fought from that result, so it was not applied.',
    eventOver: 'This event is over and its results are closed. Ask an organiser.',
    boutNotStarted: 'This bout is not started. Start it, then try again.',
    // The API's `bout_completed` on a clock press made now: a closing hit or another tablet's
    // End completed the bout while this press was on its way.
    boutCompletedMeanwhile:
      'This bout was just completed, so the clock did not move. Reopen it to go on.',
    // The API's `match_locked`: the lock came after this screen read the bout.
    boutLocked: 'This bout is locked. Reopen it, then try again.',
    accountCannotScore:
      'The account signed in on this tablet has no scoring role for this event, so nothing will save. Sign that account out, or ask an organiser.',
    pinDisabled: "This tablet's staff account is disabled, so nothing will save. Ask an organiser.",
    pinRoleCannotScore:
      "This tablet's staff account has a role that cannot score, so nothing will save. Ask an organiser.",
  },
  clock: {
    loading: 'Loading clock...',
    loadFailed: 'Failed to load clock',
    actionFailed: 'Clock action failed',
    start: 'Start',
    halt: 'Halt',
    resume: 'Resume',
    endMatch: 'End match',
    reset: 'Reset',
    reopen: 'Re-open match',
    pauseShort: 'Pause',
    totalTime: 'Total time',
    resetConfirmTitle: 'Reset the clock?',
    resetConfirmBody: 'This sets the clock to zero. Exchanges are not affected.',
    resetConfirmAction: 'Reset clock',
    resetConfirmCancel: 'Cancel',
    // The server refused a clock press of the match on screen.
    pressHeld:
      'The server refused a clock press of this match. The clock shows what the server has.',
    // The same notice for "Start round N" or "End round".
    roundHeld: 'The server refused a round action of this match.',
    // The same notice for a step of a level match: extra time, sudden death.
    levelHeld:
      'The server refused an extra time or sudden death step of this match. The clock shows what the server has.',
    // The same notice for a hit or a card the server refused.
    entryHeld: 'The server refused an entry of this match.',
    pressHeldWaits:
      'What you press on this match now waits behind it. Open Review at the top of the screen.',
  },
  endGuard: {
    title: 'End the match now?',
    message: 'Neither the point cap nor the time is reached.',
  },
  resumeGuard: {
    title: 'Time is up',
    message:
      'Per the ruleset the clock should not be restarted (time limit reached or soft-clock zone). Continue anyway, or end the match?',
    messageRound:
      'Per the ruleset the clock should not be restarted (time limit reached or soft-clock zone). Continue anyway, or end the round?',
    messageDuel:
      'Per the ruleset the clock should not be restarted (time limit reached or soft-clock zone). Continue anyway, or end the duel?',
    continueAnyway: 'Continue anyway',
    endMatch: 'End match',
  },
  result: {
    finalResult: 'Final result',
    draw: 'Draw',
    close: 'Close',
    // End match was pressed and the server has not answered it yet (ruling 11).
    notConfirmed: 'Ended on this tablet. The server has not confirmed it yet.',
    roundPoints: 'Points per round:',
    duelPoints: 'Points per duel:',
  },
  boutFlow: {
    title: 'Bout flow',
    ariaLabel: 'Running score of {redName} against {blueName}, exchange by exchange',
    axisTime: 'Match time',
    axisExchange: 'Exchange',
    start: 'Start',
    leadChanges: '{count} lead changes',
    leadChangesOne: '1 lead change',
    leadChangesNone: 'no lead change',
    longestRun: 'longest run {points} pts ({name})',
    longestRunOne: 'longest run 1 pt ({name})',
    doublesCount: 'doubles {count}/{max}',
    doubleLoss: 'double loss',
  },
  rounds: {
    counter: 'Round {current}/{total}',
    venuesCounter: 'Venues {won}/{total}',
    label: 'Round {current}',
    roundComplete: 'Round {round} complete',
    seriesTally: 'Rounds',
    startRound: 'Start round {round}',
    // The server refused the clock between two rounds: this tablet's screen was behind.
    startNextRoundFirst: 'This round is over. Start the next round first.',
    endRound: 'End round',
    // A series of duels (slice 6): the pad, the TV and the public page.
    duelCounter: 'Duel {current} of {total}',
    extraDuel: 'Extra duel',
    duelsTally: 'Duels',
    duelComplete: 'Duel {round}: {team}',
    duelDrawn: 'Duel {round}: drawn',
    startDuel: 'Start duel {round}',
    startExtraDuel: 'Start the extra duel',
    // The held-row line at the clock and in the inbox: `startNextRoundFirst` on a series of duels.
    startNextDuelFirst: 'This duel is over. Start the next duel first.',
    endDuel: 'End duel',
    // The round-break screen of a round the TABLET closed (operator, 2026-10-10).
    closedOnTablet: 'Closed on this tablet, not confirmed.',
    // "Undo last entry" when the newest entry is of a round closed on the tablet.
    undoStopsAtRound:
      'The entries before this round are closed with their round on this tablet. Nothing of this round is left to undo.',
    // The round-break screen of a round "End round" closed, after an undo (operator, 2026-10-11).
    undoneStaysClosed: 'Cancelled: {entry}. Round {round} stays closed.',
    // The same, when this tablet's list did not hold the entry.
    undoneUnnamedStaysClosed: 'The last entry was cancelled. Round {round} stays closed.',
    // The same three on a series of duels (slice 6).
    undoStopsAtDuel:
      'The entries before this duel are closed with their duel on this tablet. Nothing of this duel is left to undo.',
    undoneDuelStaysClosed: 'Cancelled: {entry}. Duel {round} stays closed.',
    undoneUnnamedDuelStaysClosed: 'The last entry was cancelled. Duel {round} stays closed.',
  },
  // What the referee does about a bout that is LEVEL when the clock runs out.
  // The phase's chain decides: a pool bout is simply a draw, an elimination
  // bout plays extra time and then sudden death.
  level: {
    refusedExtraTime: 'Scores are level. Play {seconds}s of extra time.',
    refusedSuddenDeath: 'Scores are level. Play on until one fighter leads.',
    // The bout is level but its time is NOT up. Nothing to play yet — the
    // remedies come after the limit, never before it.
    refusedTimeNotFinished: 'Scores are level, but time is not finished. Keep fighting.',
    playExtraTime: 'Extra time {seconds}s',
    playSuddenDeath: 'Sudden death',
    // "Undo last entry" when the newest entry is from before a step this tablet still holds.
    undoStopsAtStep:
      'The entries before this extra time or sudden death are closed on this tablet. Nothing after it is left to undo.',
    // "Reset clock" refused: a level step is taken (operator, 2026-10-16). A Reopen keeps the chain.
    resetRefused: 'Extra time or sudden death is under way: the clock cannot be reset.',
    suddenDeathBanner: 'SUDDEN DEATH',
    // Never "the next point decides": one exchange can score both fighters.
    suddenDeathHint: 'Ends when one fighter leads',
  },
  freshness: {
    live: 'Live',
    polling: 'Slower updates',
    stale: 'Not updating',
    disabled: 'Live updates off',
  },
  liveMatch: {
    red: 'Fighter 1',
    blue: 'Fighter 2',
    noExchanges: 'No exchanges yet.',
    voidedHidden: '{count} voided exchange{plural} hidden',
    directCard: 'Direct card',
    matchLost: 'Match lost',
    started: 'Started',
    ended: 'Ended',
    referee: 'Referee',
    doubleLoss: 'Double loss',
    doubleLossSubtitle: 'Both fighters lose - double cap reached',
    blackCard: 'Black card',
    upNext: 'Up next',
    versus: 'vs',
    waitingForMatch: 'Waiting for next match...',
    noQueue: 'No more matches scheduled on this piste today',
  },
  // Who is on the piste for a team (slice 2b, `onPisteLabel` in @myclash/ui/on-piste): the pad,
  // the TV and the public live page. The only words of slice 2b here: web-public loads `scoring`.
  onPiste: {
    // `{who}`: the Fighter's name, or one of the two below, or "—" before the first line-up.
    line: 'On piste: {who}',
    // A number with no named member (ruling 1179).
    emptySeat: 'Fighter {position}',
    // A member whose row lost its Person: the number stays, the name is gone (ruling 1181).
    removedSeat: 'Seat {position} (removed)',
  },
  pad: {
    rulesChanged: 'The organiser changed the rules of this match.',
    noExchangeReason: 'Reason for no exchange',
    afterblowTitleDeductive: '{attacker} +{attackerPts}, {defender} +0 (deductive)',
    afterblowTitleFull: '{attacker} +{attackerPts}, {defender} +{defenderPts}',
    // Referenced two ways: the pad's reason picker, and NO_EXCHANGE_REASON_KEY
    // in @myclash/ui exchange-timeline.ts, which labels a recorded row.
    noExchangeReasons: {
      outOfBounds: 'Out of bounds',
      simultaneousStop: 'Simultaneous stop',
      noValidHit: 'No valid hit',
      other: 'Other',
    },
  },
  // web-staff only: this app is the one hybrid surface (light chrome over a
  // dark pad), so `hybrid` has no meaning in web-admin or web-public.
  theme: {
    change: 'Colour theme: {current}. Change to {next}.',
    hybrid: 'Hybrid',
    dark: 'Dark',
    light: 'Light',
  },
  penalties: {
    group: 'Group',
    cards: {
      yellow: 'Yellow',
      red: 'Red',
      black: 'Black',
    },
  },
  forfeits: {
    title: 'Forfeit',
    fighter: 'Fighter',
    team: 'Team',
    reason: 'Reason',
    canContinue: 'Fighter can continue in the tournament',
    note: 'Optional note',
    record: 'Record forfeit',
    recording: 'Recording...',
    recordError: 'Could not record forfeit.',
    rulesInvalid:
      'The forfeit rules of this tournament cannot be read. Ask an organiser to fix its penalty ruleset.',
    rulesUnconfirmed:
      'The pad could not read the forfeit rules of this tournament: answer as they say.',
    confirmTitle: 'Record forfeit?',
    confirmBody: '{fighter} will forfeit this match. This ends the bout.',
    reasons: {
      injury: 'Injury',
      voluntary: 'Voluntary',
      no_show: 'Did not come',
      black_card_1: 'Black card',
      black_card_2: 'Second black card',
      conduct_violation: 'Conduct violation',
    },
  },
} as const satisfies MessageTree;
