import type { MessageTree } from '../../message-tree.js';

/**
 * Strings only the scoring pad reads. The public site loads `scoring` whole on every page
 * (`surfaces/public.ts`); a string here ships to the pad (`surfaces/staff.ts`) and not to the
 * public site, whose page-load budget is in `scripts/check-bundle-budgets.mjs`.
 */
export const pad = {
  quarantine: {
    // The API's `bout_side_missing`: a hit, a card or a Start for a bout that waits for a Fighter.
    boutSideMissing:
      'Held here, not lost: this bout was waiting for a Fighter. Retry once both Fighters are on the bout, or discard it.',
    // The API's `database_refused` and `sequence_taken` (ruling 1148).
    databaseRefused:
      "Held here, not lost: the server's database refused this entry. Retry. If it is refused again, ask an organiser before you discard it.",
    sequenceTaken:
      'Held here, not lost: another entry of this bout already has its number. Retry: the tablet reads the bout again and gives it a new number.',
    // The API's `match_not_found`, `entry_id_taken`, `not_a_side` and `no_penalty_ruleset`.
    boutGone:
      'Held here, not lost: this bout does not exist on the server any more. Ask an organiser before you discard it.',
    entryIdTaken:
      'Held here, not lost: another entry on the server has its id. A retry cannot save it. Enter it again by hand, then discard it.',
    notASide:
      'Held here, not lost: the Fighter or the team it names is not on this bout any more. Retry if they are put back on it. Or, if it still counts, enter it again for the right side, then discard it.',
    noPenaltyRules:
      'Held here, not lost: the server has no penalty rules for this bout. Ask an organiser to choose them, then retry.',
    // A change of fighter the server refused (slice 2b, ruling 1192): it holds nothing of its bout.
    typeLineup: 'Change of fighter',
    // `{team}`: the team's name. `{name}`: the Fighter who goes on. `{position}`: the number.
    lineupWho: '{team}: {name} as number {position}',
    lineupWhoEmpty: '{team}: Fighter {position}',
    discardLineupTitle: 'Discard this change of fighter?',
    discardLineupBody:
      'This deletes a change of fighter recorded on this tablet. It never reaches the server. No entry of its match waits behind it. If it still counts, make the change again.',
    // The API's `lineup_not_a_side`: a re-fill moved the team out of the bout. It can come back.
    lineupNotASide:
      'Held here, not lost: this team is not on this bout any more. Retry if the team is put back on this bout, or discard it.',
    lineupBeforeReset:
      'This change of fighter was made before the bout was reset, so the server did not accept it. It belongs to the fight that was cancelled. Discard it.',
    lineupTooOld:
      'This change of fighter was made more than a day before it was sent, so the server did not accept it. Discard it.',
    // Our own `lineup_row_damaged`: the tablet's store holds the row damaged; it was never sent.
    lineupDamaged:
      'This change of fighter could not be read on this tablet. Discard it, then pick again.',
    // Any other refusal of a change of fighter: never the server's English.
    lineupRefused:
      'Held here, not lost: the server did not accept this change of fighter. Retry, or discard it and make the change again.',
    // Declared orders the server refused (slice 5): Discard only, and the line names nobody.
    typeOrders: 'Declared orders',
    // The API's `orders_already_declared`: another tablet's pair reached the server first (1255).
    ordersAlreadyDeclared:
      'The orders of this bout were already entered on another tablet. Discard these: the bout follows the orders the server holds.',
    // The API's `orders_bout_started`: "Enter again" after the Start; the pair it names stays.
    ordersBoutStarted:
      'These orders reached the server after the bout started, so it kept the orders it had. Discard these.',
    ordersNotASide:
      'A team of these orders is not on this bout any more. Discard them, then enter the orders again before the Start.',
    ordersIncomplete:
      'These orders do not give each number once, or name someone who is not of the team. Discard them, then enter the orders again before the Start.',
    // A locked bout, an Event over, a tablet not allowed: a new pair is refused the same way.
    ordersAskAnOrganiser:
      'The server did not accept these orders. Discard them, then ask an organiser.',
    // Any other refusal of declared orders: never the server's English.
    ordersRefused:
      'The server did not accept these orders. Discard them, then enter the orders again before the Start.',
    discardOrdersTitle: 'Discard these orders?',
    discardOrdersBody:
      'The orders stay as the server holds them. Enter them again before the Start if they are wrong.',
  },
  lice: {
    // The sync bar while the inbox holds changes of fighter or declared orders only: no hit and no
    // match waits. One sentence true of both kinds (slice 5).
    entryRefused: 'A CHANGE OF FIGHTER OR THE ORDERS WERE NOT RECORDED. OPEN REVIEW',
  },
  // "Who starts?" at the Start of a team bout and at each "Start round N" (slice 2b, ruling 1186).
  whoStarts: {
    title: 'Who starts?',
    titleRound: 'Who starts round {round}?',
    // A Reserve takes the number pre-chosen on the list (ruling 1191).
    reserveAs: 'Reserve · goes on as number {position}',
    // Shown while a team has no pick (a relay that reached round 2 with no line-up, ruling 1202).
    pickEach: 'Pick who starts for each team.',
    confirm: 'Confirm',
  },
  // "Who fights?" at the Start of each duel of a series of duels (slice 6, rulings 1242, 1243,
  // 1308). `{n}`: the duel's number; `{total}`: the regular duels of the bout.
  duel: {
    whoFights: 'Who fights? Duel {n} of {total}',
    whoFightsExtra: 'Who fights the extra duel?',
    // A member who fought another duel of this Match: she cannot fight this one (ruling 1243).
    fought: 'fought duel {n}',
    pickEach: 'Pick who fights for each team.',
    // At a halt of a running duel, in place of "Change fighter" (ruling 1309). `{team}`: a team's
    // name; `{n}`: the duel.
    wrongFighter: 'Wrong Fighter',
    wrongFighterFor: 'Wrong Fighter for {team}',
    wrongFighterTitle: 'Wrong Fighter · {team} · duel {n}',
    wrongFighterExtraTitle: 'Wrong Fighter · {team} · extra duel',
    wrongFighterHelp: 'Only a member who has not fought.',
    // The extra duel: any member may fight it, also one who fought (ruling 1308).
    wrongFighterExtraHelp: 'Any member may fight the extra duel.',
    // "Duel lost" (rulings 1243, 1310): at a halt of a running duel, a team loses it (`{team}`,
    // duel `{n}`); in "Who fights?", a side with nobody to fight, or neither team. The Confirm
    // says whether the loss ends the bout: the extra duel, a clinch, the last duel of a Pool.
    lost: 'Duel lost',
    lostFor: 'Duel lost for {team}',
    lostConfirm: '{team} loses duel {n}. The bout goes on.',
    lostConfirmEnds: '{team} loses duel {n}. The bout ends.',
    lostConfirmExtra: '{team} loses the extra duel. The bout ends.',
    noFighter: 'Duel lost: no Fighter',
    bothMissing: 'Nobody for either team: drawn duel',
  },
  // A blind line-up (slice 5, rulings 1252-1257): each team's Order entered at the Start, the
  // first one hidden until the second is entered, then both shown. `{team}`: a team's name;
  // `{position}`: a Slot number; `{name}`: a Fighter's name, or "Fighter 2" for an empty seat.
  blind: {
    // The button on a bout not started: before any Order, then once a draft or a pair exists.
    enterOrders: 'Enter the orders',
    orders: 'Orders',
    firstTitle: "Red: {team}'s order",
    secondTitle: "Blue: {team}'s order",
    number: 'Number {position}',
    who: 'Who fights as number {position}',
    moveUp: 'Move {name} up',
    moveDown: 'Move {name} down',
    confirm: 'Confirm',
    // The only words between the two entries: the first Order is nowhere on the screen.
    hidden: "The first order is entered. Give the tablet to {team}'s captain.",
    next: 'Next',
    revealTitle: 'Declared orders',
    enterAgain: 'Enter again',
    startWithout: 'Start without orders',
    start: 'Start',
    close: 'Close',
    // A pair the server holds reached this tablet while an Order was being entered here, or in
    // place of the pair on the reveal: another tablet's, or this tablet's own pair sent before
    // "Enter again". So the words name no tablet.
    elsewhere: 'These orders were already entered. The tablet now shows them.',
  },
  // The presentation of a final on the big screen, before its start (ruling 1822). `{name}`: a
  // Fighter's or a team's name, "VS", or "comparison".
  presentation: {
    title: 'Presentation on the big screen',
    present: 'Present the Fighters',
    presentTeams: 'Present the teams',
    onScreen: 'On the screen: {name}',
    next: 'Next: {name}',
    versus: 'VS',
    comparison: 'comparison',
    // After the comparison of two teams: the scoreboard, with "Declared orders" on it (`tv.orders`).
    declaredOrders: 'declared orders',
    back: 'Back',
    stop: 'Stop',
    needsNetwork: 'The presentation needs the network.',
    started: 'This bout has started, or it is locked.',
    noAnswer: 'The server did not answer. Try again.',
    notOffered: 'This bout is not presented any more.',
  },
  // "Change fighter" at a halt of a team bout (slice 2b, call 8): the same list as "Who starts?".
  changeFighter: {
    button: 'Change fighter',
    // The button's name for a screen reader: two of them sit on the screen, one per team.
    buttonFor: 'Change fighter for {team}',
    title: 'Change fighter · {team}',
    // Shown while nothing is picked (a bout with nobody on yet, ruling 1204).
    pick: 'Pick who goes on.',
  },
  // A team bout's swap rule, at a halt (slice 3a, call 17; ruling 1227).
  swap: {
    // On the lit "Change fighter" of a team with names, and above "Swap done" of a team without.
    due: 'Swap due',
    // The lit "Change fighter"'s name for a screen reader.
    dueFor: 'Swap due for {team}: change fighter',
    // A team with no names: the official saw the swap, the tablet notes it (design decision 2b).
    done: 'Swap done',
    doneFor: 'Swap done for {team}',
    notSaved: 'The swap was not noted on this tablet. Try again.',
    // The window at Resume, titled "Swap due" (ruling 1283): a team with no names gets one line.
    nowFor: '{team}: swap now',
    swap: 'Swap',
    // The swap is noted, who is on stays on, and the clock runs.
    notNow: 'Not now',
    // Writes nothing and presses nothing.
    back: 'Back',
    // "End match" under survivor while no team is out and time is left, or with no time limit
    // (rulings 1289, 1290): the tablet's own refusal, and the server's when it holds the End.
    survivorNotOver: 'No team is out yet. Keep fighting.',
  },
  gear: {
    // Read before the name on the gear chip of the member on the piste (ruling 1185).
    onPiste: 'On the piste:',
  },
  match: {
    // A bracket bout with a side still to come (operator, 2026-11-24).
    waitingForFighter:
      'Waiting for a Fighter. This bout takes no Start, hit, card or colour swap until both sides are known.',
  },
  corrections: {
    // The API's `bout_side_missing`, on a call sent at once (the colour swap), and the pad's own.
    boutSideMissing: 'This bout is waiting for a Fighter. Try again once both sides are known.',
    // Other refusals of a call sent at once, each by the API's code (ruling 1148).
    heldByForfeit:
      'A forfeit or a decision holds this bout. Re-open match cancels a decision. For a forfeit, ask an organiser. Then try again.',
    // True of both cases: the bout ended otherwise, or by this same forfeit (ruling 1214).
    alreadyClosed: 'This bout is already over or voided. Reload the bout to see where it stands.',
    clockRefused:
      'The clock cannot do this now: it may have been moved from another device. Check the clock.',
    boutGone: 'The server does not find this bout. Go back to the list of bouts.',
    entryGone: 'This entry is not on the server any more. Reload the bout.',
    alreadyVoided: 'This entry is already undone. Reload the bout.',
    notASide: 'This Fighter or team is not on this bout any more. Reload the bout.',
  },
} as const satisfies MessageTree;
