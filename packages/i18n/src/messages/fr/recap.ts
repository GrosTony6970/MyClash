import type { DeepString } from '../../message-tree.js';
import type { recap as enRecap } from '../en/recap.js';

// Locked to EN's exact shape: a missing or extra key is a tsc error here.
// No word depends on the person's gender: "personnes" and "adversaire", never an adjective about the reader.
export const recap = {
  withTeam: 'Avec {team}',
  cover: {
    boutsOne: 'Un combat',
    bouts: '{count} combats',
    refereedOne: 'Un combat arbitré',
    refereed: '{count} combats arbitrés',
    atTableOne: 'Un combat à la table',
    atTable: '{count} combats à la table',
    crewOne: 'Un combat dans l’équipe d’arbitrage',
    crew: '{count} combats dans l’équipe d’arbitrage',
    followedOne: 'Un atelier suivi',
    followed: '{count} ateliers suivis',
    taughtOne: 'Un atelier animé',
    taught: '{count} ateliers animés',
  },
  places: {
    ofFighters: 'sur {count} combattants',
    ofTeams: 'sur {count} équipes',
    gold: 'Médaille d’or',
    silver: 'Médaille d’argent',
    bronze: 'Médaille de bronze',
    medalWithTeam: '{medal} avec {team}',
    amongFighters: 'Parmi {count} combattants',
    amongTeams: 'Parmi {count} équipes',
    row: '{place} sur {count}',
    inPools: 'En poules',
    inSwiss: 'En rondes suisses',
  },
  bestWin: {
    title: 'Plus belle victoire',
    stageAndDay: '{stage}, {day}',
    day: 'Le {day}',
  },
  crew: {
    title: 'Arbitrage',
    titleAtTable: 'L’équipe d’arbitrage',
    refereedOne: 'combat arbitré',
    refereed: 'combats arbitrés',
    atTableOne: 'combat à la table',
    atTable: 'combats à la table',
    inCrewOne: 'combat dans l’équipe d’arbitrage',
    inCrew: 'combats dans l’équipe d’arbitrage',
    piste: 'Sur la piste',
    table: 'À la table',
    pistesOne: 'Sur une seule piste',
    pistes: 'Sur {count} pistes',
  },
  taught: {
    title: 'Transmis',
    workshopsOne: 'atelier animé',
    workshops: 'ateliers animés',
    peopleOne: 'Avec une personne',
    people: 'Avec {count} personnes',
  },
  workshops: {
    title: 'Appris',
    workshopsOne: 'atelier suivi',
    workshops: 'ateliers suivis',
  },
  teammates: {
    title: 'Côte à côte',
    namesOne: 'nom sur la feuille d’équipe',
    names: 'personnes, une équipe',
  },
  winsInARow: {
    title: 'Belle série',
    wins: 'victoires de suite',
    bouts: 'En {count} combats',
  },
  points: {
    titleOne: 'Point marqué',
    title: 'Points marqués',
    boutsOne: 'en un combat',
    bouts: 'en {count} combats',
    // A no-break space before each colon: a line never starts with one.
    fastestOne: 'Le plus rapide : une seconde après le début du combat.',
    fastest: 'Le plus rapide : {seconds} secondes après le début du combat.',
  },
  peopleMet: {
    title: 'De l’autre côté de la piste',
    opponentsOne: 'adversaire',
    opponents: 'adversaires',
    allNew: 'Pour la première fois sur MyClash',
    someNew: 'Dont {count} pour la première fois sur MyClash',
  },
  timeAtPiste: {
    title: 'Au bord de la piste',
    sentence: 'pour que les autres combattent',
  },
  medalBouts: {
    title: 'Dans l’équipe d’arbitrage',
    finalsOne: 'finale',
    finals: 'finales',
    bronzesOne: 'petite finale',
    bronzes: 'petites finales',
    both: 'combats pour une médaille',
  },
  thankYou: {
    title: 'Merci',
    fightersOne: 'personne a pu combattre grâce à vous',
    fighters: 'personnes ont pu combattre grâce à vous',
  },
  practice: {
    title: 'Aux ateliers',
    sentence: 'de pratique',
    othersOne: 'Avec une autre personne',
    others: 'Avec {count} autres personnes',
  },
  // No-break spaces: a number never leaves its "h".
  duration: {
    hours: '{hours}\u00a0h',
    hoursAndMinutes: '{hours}\u00a0h\u00a0{minutes}',
  },
} as const satisfies DeepString<typeof enRecap>;
