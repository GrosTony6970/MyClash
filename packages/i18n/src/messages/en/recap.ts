import type { MessageTree } from '../../message-tree.js';

/**
 * The words on the cards of a recap (rulings 1900 to 1926). The recap's page alone loads them: they are not in
 * `surfaces/public.ts`, whose words are in every page of the public site.
 *
 * A key that ends with `One` is the singular of the key beside it. The large number stands above the sentence, so
 * most sentences go on from it: "34 / bouts refereed". No word depends on the person's gender.
 */
export const recap = {
  /** The browser's tab. */
  title: 'My recap',
  /** Around the cards. "Share" is a word of every page (`publicApp.share`). */
  page: {
    row: 'Your cards',
    position: 'Card {at} of {count}',
    previous: 'Previous card',
    next: 'Next card',
    save: 'Save the picture',
    saved: 'Saved',
    saveFailed: 'Picture not saved',
    failed: 'The pictures could not be made.',
  },
  withTeam: 'With {team}',
  cover: {
    boutsOne: 'One bout',
    bouts: '{count} bouts',
    refereedOne: 'One bout refereed',
    refereed: '{count} bouts refereed',
    atTableOne: 'One bout at the table',
    atTable: '{count} bouts at the table',
    crewOne: 'One bout in the crew',
    crew: '{count} bouts in the crew',
    followedOne: 'One Workshop',
    followed: '{count} Workshops',
    taughtOne: 'One Workshop taught',
    taught: '{count} Workshops taught',
  },
  places: {
    ofFighters: 'of {count} Fighters',
    ofTeams: 'of {count} teams',
    gold: 'Gold medal',
    silver: 'Silver medal',
    bronze: 'Bronze medal',
    medalWithTeam: '{medal} with {team}',
    amongFighters: 'Out of {count} Fighters',
    amongTeams: 'Out of {count} teams',
    row: '{place} of {count}',
    inPools: 'In the Pools',
    inSwiss: 'In the Swiss rounds',
  },
  bestWin: {
    title: 'Best win',
    stageAndDay: '{stage}, on {day}',
    day: 'On {day}',
  },
  crew: {
    title: 'Refereeing',
    titleAtTable: 'The crew',
    refereedOne: 'bout refereed',
    refereed: 'bouts refereed',
    atTableOne: 'bout at the table',
    atTable: 'bouts at the table',
    inCrewOne: 'bout in the crew',
    inCrew: 'bouts in the crew',
    piste: 'On the piste',
    table: 'At the table',
    pistesOne: 'On one piste',
    pistes: 'On {count} pistes',
  },
  taught: {
    title: 'Teaching',
    workshopsOne: 'Workshop taught',
    workshops: 'Workshops taught',
    peopleOne: 'With one person',
    people: 'With {count} people',
  },
  workshops: {
    title: 'Learned',
    workshopsOne: 'Workshop',
    workshops: 'Workshops',
  },
  teammates: {
    title: 'Shoulder to shoulder',
    namesOne: 'name on the team sheet',
    names: 'Fighters, one team',
  },
  winsInARow: {
    title: 'On a run',
    wins: 'wins in a row',
    bouts: 'In {count} bouts',
  },
  points: {
    titleOne: 'Point scored',
    title: 'Points scored',
    boutsOne: 'in one bout',
    bouts: 'in {count} bouts',
    fastestOne: 'The fastest came one second after the start.',
    fastest: 'The fastest came {seconds} seconds after the start.',
  },
  peopleMet: {
    title: 'Across the piste',
    opponentsOne: 'opponent',
    opponents: 'opponents',
    allNew: 'For the first time on MyClash',
    someNew: '{count} for the first time on MyClash',
  },
  timeAtPiste: {
    title: 'At the piste',
    sentence: 'so that others could fight',
  },
  medalBouts: {
    title: 'In the crew',
    finalsOne: 'final',
    finals: 'finals',
    bronzesOne: 'bronze bout',
    bronzes: 'bronze bouts',
    both: 'bouts for a medal',
  },
  thankYou: {
    title: 'Thank you',
    fightersOne: 'Fighter could fight because of you',
    fighters: 'Fighters could fight because of you',
  },
  practice: {
    title: 'At the Workshops',
    sentence: 'of practice',
    othersOne: 'With one other person',
    others: 'With {count} other people',
  },
  // No-break spaces: a number never leaves its "h".
  duration: {
    hours: '{hours}\u00a0h',
    hoursAndMinutes: '{hours}\u00a0h\u00a0{minutes}',
  },
} as const satisfies MessageTree;
