import type { MessageTree } from '../../message-tree.js';

/**
 * The automatic notices the API sends: a phone alert and, for a reader with no
 * push subscription, an email. No browser reads this namespace, so it is in no
 * surface. The API prints each text in French and in English side by side.
 */
export const notices = {
  lock: {
    title: 'Referee assignment updated',
    body: '{role} has been updated.',
    bodyForBout: '{role} for {bout} has been updated.',
    yourDuty: 'Your referee assignment',
  },
  workshopCancelled: {
    title: 'Workshop cancelled',
    body: '{workshop} was cancelled.',
    bodyAt: '{workshop} on {when} was cancelled.',
    yourWorkshop: 'Your workshop',
  },
  workshopMoved: {
    title: 'Workshop moved',
    body: '{workshop} now starts {when}, {where}.',
    bodyNoPlace: '{workshop} now starts {when}.',
    bodyNoTime: '{workshop} was moved. Its new time is not set yet.',
    yourWorkshop: 'Your workshop',
  },
  waitlistPromoted: {
    title: 'Workshop place confirmed',
    body: 'You have been promoted from the waitlist for {workshop}.',
    bodyAt: 'You have been promoted from the waitlist for {workshop} on {when}.',
    yourWorkshop: 'Your workshop',
  },
  resultsPublished: {
    title: 'Results published',
    body: '{tournament} results are now published.',
  },
  recapReady: {
    title: 'Your recap is ready',
    body: '{event} in a few cards, ready to share.',
  },
  // To the organisers, after the last bout: the API shows no final ranking until they answer.
  finalPlacesWait: {
    title: 'Final ranking waits for you',
    body: '{tournament} is over, but some entrants are exactly level. Say who comes first, or share the place.',
  },
  // To the organisers: the bracket did not fill itself after the last Pool or Swiss bout.
  // To the organisers: the table recorded who wins (rulings 2056, 2058), or undid it.
  winnerDecided: {
    title: 'Winner decided by the head referee',
    body: '{bout}: {winner} wins against {loser} by decision of the head referee. The score did not change.',
  },
  decisionCancelled: {
    title: 'Winner decision cancelled',
    body: '{bout}: the decision that {winner} wins against {loser} was cancelled at the table. The match was re-opened or reset.',
  },
  bracketNotFilled: {
    title: 'Bracket not filled',
    body: 'The bracket of {tournament} could not be filled. Press “Auto-populate bracket” to finish it.',
  },
  // To the organisers: a name entered a bout, and its Fighter was to referee at that time.
  refereesChanged: {
    title: 'Referees changed',
    inItReplaced: '{old} fights in {unit}: {new} referees it.',
    inItEmpty: '{old} fights in {unit}. Nobody is free: a place is empty.',
    inItStarted: '{old} fights in {unit}, which has started. Change the referee by hand.',
    // No place of the unit takes the role any more: nobody is looked for (ruling 1075).
    inItNoPlace:
      '{old} fights in {unit}. The place was taken out in Staffing: nobody replaces them.',
    thenReplaced: '{old} fights at the time of {unit}: {new} referees it.',
    thenEmpty: '{old} fights at the time of {unit}. Nobody is free: a place is empty.',
    thenStarted:
      '{old} fights at the time of {unit}, which has started. Change the referee by hand.',
    thenNoPlace:
      '{old} fights at the time of {unit}. The place was taken out in Staffing: nobody replaces them.',
    more: 'And {count} more.',
    aReferee: 'A referee',
  },
  refereeCheckFailed: {
    title: 'Check the referees',
    body: 'New names entered bouts, and MyClash could not check the referees. Open the referee assignments: a clash is shown there in red.',
  },
  // To the referee taken off.
  refereeDutyRemoved: {
    title: 'Referee assignment removed',
    body: 'You no longer referee {unit}: you fight at that time.',
  },
  // To a referee whose bouts moved by 15 minutes or more (ruling 1073).
  refereeDutyMoved: {
    title: 'Referee assignment moved',
    startsAt: 'Your duty in {unit} now starts at {when}.',
    startsOn: 'Your duty in {unit} now starts on {when}.',
    continuesAt: 'Your duty in {unit} now continues at {when}.',
    continuesOn: 'Your duty in {unit} now continues on {when}.',
    noTime: 'Your duty in {unit} was moved. Its new time is not set yet.',
  },
  swissRound: {
    title: '{tournament} — round {round}',
    subject: '{tournament}: round {round} pairings',
    bye: 'You have a bye in round {round}.',
    pairings: 'Round {round} pairings are published.',
    face: 'Round {round}: you face {opponent}.',
    faceOn: 'Round {round}: you face {opponent} on {piste}.',
    nextOpponent: 'your next opponent',
  },
  poolRound: {
    title: '{tournament} — pool round {round}',
    subject: '{tournament}: pool round {round} is drawn',
    goOn: 'You go on to pool round {round}: {pool}.',
    goOnOn: 'You go on to pool round {round}: {pool}, {piste}.',
    goOnWhen: 'You go on to pool round {round}: {pool}, {when}.',
    goOnOnWhen: 'You go on to pool round {round}: {pool}, {piste}, {when}.',
    over: 'Pool round {before} is over: you are {place} of {count}.',
    // To each member of a team of a team Tournament (ruling 1434).
    teamGoOn: 'Your team {team} goes on to pool round {round}: {pool}.',
    teamGoOnOn: 'Your team {team} goes on to pool round {round}: {pool}, {piste}.',
    teamGoOnWhen: 'Your team {team} goes on to pool round {round}: {pool}, {when}.',
    teamGoOnOnWhen: 'Your team {team} goes on to pool round {round}: {pool}, {piste}, {when}.',
    teamOver: 'Pool round {before} is over: your team {team} is {place} of {count}.',
    // A Pool of a round with levels (S2 part 3).
    poolUpper: '{pool} (Upper)',
    poolLower: '{pool} (Lower)',
  },
  newEvent: {
    subject: '{organiser} published {event}',
    anOrganiser: 'An organiser',
  },
  matchStarting: {
    title: 'Match starting soon',
    body: '{bout} starts soon.',
    yourMatch: 'Your match',
  },
  matchLate: {
    title: 'Your piste is running late',
    body: '{piste} is running late: {before} bouts before yours. We will tell you when you are next.',
    yourPiste: 'Your piste',
  },
  matchNext: {
    title: 'You are next',
    body: 'You are next on {piste}: {bout}.',
    yourPiste: 'your piste',
    yourMatch: 'your bout',
  },
  followLate: {
    title: 'Followed fighter: the piste is late',
    body: '{fighter} fights later than planned: {piste} is running late, {before} bouts before. We will tell you when it is their turn.',
    aFighter: 'A followed fighter',
    theirPiste: 'their piste',
  },
  followNext: {
    title: 'Followed fighter is next',
    body: '{fighter} is next on {piste}: {bout}.',
    aFighter: 'A followed fighter',
    theirPiste: 'their piste',
    theirMatch: 'their bout',
  },
  refereeLate: {
    title: 'Your duty starts late',
    body: '{role} starts later than planned: {piste} is running late, {before} bouts before. We will tell you when it is next.',
    bodyForBout:
      '{role} starts later than planned for {bout}: {piste} is running late, {before} bouts before. We will tell you when it is next.',
    yourDuty: 'Your referee assignment',
    yourPiste: 'your piste',
  },
  refereeNext: {
    title: 'Your duty is next',
    body: '{role} is next on {piste}.',
    bodyForBout: '{role} is next on {piste}: {bout}.',
    yourDuty: 'Your referee assignment',
    yourPiste: 'your piste',
  },
  followRefereeLate: {
    title: 'Followed referee: the piste is late',
    body: '{referee} referees later than planned: {piste} is running late, {before} bouts before. We will tell you when it is their turn.',
    bodyForBout:
      '{referee} referees {bout} later than planned: {piste} is running late, {before} bouts before. We will tell you when it is their turn.',
    aReferee: 'A followed referee',
    theirPiste: 'their piste',
  },
  followRefereeNext: {
    title: 'Followed referee is next',
    body: '{referee} referees next on {piste}.',
    bodyForBout: '{referee} referees next on {piste}: {bout}.',
    aReferee: 'A followed referee',
    theirPiste: 'their piste',
  },
  workshopStarting: {
    title: 'Workshop starting soon',
    body: '{workshop} starts soon.',
    yourWorkshop: 'Your workshop',
  },
  refereeStarting: {
    title: 'Referee slot starting soon',
    body: '{role} starts soon.',
    bodyForBout: '{role} starts soon for {bout}.',
    yourDuty: 'Your referee assignment',
  },
  followMatch: {
    title: 'Followed fighter starting soon',
    body: '{fighter} fights in {minutes} min - {bout} vs {opponent} on {piste}.',
    aFighter: 'A followed fighter',
    anOpponent: 'an opponent',
    aMatch: 'Match',
    theirPiste: 'their piste',
  },
  followReferee: {
    title: 'Followed referee starting soon',
    body: '{referee} referees in {minutes} min.',
    bodyBout: '{referee} referees in {minutes} min - {bout}.',
    bodyPiste: '{referee} referees in {minutes} min on {piste}.',
    bodyBoutPiste: '{referee} referees in {minutes} min - {bout} on {piste}.',
    aReferee: 'A followed referee',
  },
  followWorkshop: {
    title: 'Followed instructor workshop soon',
    body: '{workshop} with {instructor} starts in {minutes} min.',
    aWorkshop: 'A workshop',
    anInstructor: 'A followed instructor',
  },
  correctionRejected: {
    title: 'Exchange correction rejected',
    hitChanged:
      'An administrator changed this exchange. Ask again if the new exchange is wrong too.',
    boutReset: 'This bout was reset and will be fought again, so your request was closed.',
  },
  correctionRequest: {
    noReason: 'No reason given',
  },
  correctionApproved: {
    title: 'Exchange correction approved',
    body: 'The correction you asked for was made.',
  },
  // FightBook: no names, these show on a locked phone.
  sparRequestReceived: {
    title: 'New spar request',
    body: 'Open FightBook to answer.',
  },
  sparAgreed: {
    title: 'Spar agreed',
    body: 'Your spar request was accepted. It is in My spars.',
  },
  sparStarting: {
    title: 'Spar soon',
    body: 'Your spar starts in 10 minutes.',
  },
  sparCancelled: {
    title: 'Spar cancelled',
    body: 'A spar you agreed to was cancelled.',
  },
  sparFlagRaised: {
    title: 'A safety report needs a look',
    body: 'A fighter reported a safety problem on a spar.',
  },
  sparMarkedDone: {
    title: 'A spar was marked as done',
    body: 'You can undo it until two days after the spar day.',
  },
  sparCallAnswered: {
    title: 'Someone is in for your open call',
    body: 'Open FightBook to pick who you spar with.',
  },
  sparCallPicked: {
    title: 'You were picked',
    body: 'The spar is in My spars.',
  },
} as const satisfies MessageTree;
