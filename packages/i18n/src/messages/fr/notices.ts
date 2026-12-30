import type { DeepString } from '../../message-tree.js';
import type { notices as enNotices } from '../en/notices.js';

// Locked to EN's exact shape: a missing or extra key is a tsc error here.
export const notices = {
  lock: {
    title: "Affectation d'arbitrage mise à jour",
    body: 'Mise à jour : {role}.',
    bodyForBout: 'Mise à jour : {role}, {bout}.',
    yourDuty: "votre affectation d'arbitrage",
  },
  workshopCancelled: {
    title: 'Atelier annulé',
    body: 'Annulé : {workshop}.',
    bodyAt: 'Annulé : {workshop}, {when}.',
    yourWorkshop: 'votre atelier',
  },
  workshopMoved: {
    title: 'Atelier déplacé',
    body: 'Nouvel horaire : {workshop}, {when}, {where}.',
    bodyNoPlace: 'Nouvel horaire : {workshop}, {when}.',
    bodyNoTime: "Déplacé : {workshop}. Le nouvel horaire n'est pas encore fixé.",
    yourWorkshop: 'votre atelier',
  },
  waitlistPromoted: {
    title: 'Place en atelier confirmée',
    body: "Vous quittez la liste d'attente : votre place est confirmée pour {workshop}.",
    bodyAt: "Vous quittez la liste d'attente : votre place est confirmée pour {workshop}, {when}.",
    yourWorkshop: 'votre atelier',
  },
  resultsPublished: {
    title: 'Résultats publiés',
    body: '{tournament} : les résultats sont publiés.',
  },
  recapReady: {
    title: 'Votre récap est prêt',
    body: '{event} en quelques cartes, à partager.',
  },
  finalPlacesWait: {
    title: 'Classement final en attente',
    body: '{tournament} est terminé, mais des participants sont exactement à égalité. Dites qui passe devant, ou partagez la place.',
  },
  // To the organisers: the table recorded who wins (rulings 2056, 2058), or undid it.
  winnerDecided: {
    title: 'Vainqueur décidé par l’arbitre principal',
    body: '{bout} : {winner} gagne contre {loser} par décision de l’arbitre principal. Le score n’a pas changé.',
  },
  decisionCancelled: {
    title: 'Décision du vainqueur annulée',
    body: '{bout} : la décision donnant la victoire à {winner} contre {loser} a été annulée à la table. L’assaut a été rouvert ou réinitialisé.',
  },
  bracketNotFilled: {
    title: 'Tableau non rempli',
    body: "Le tableau de {tournament} n'a pas pu être rempli. Appuyez sur « Remplir le tableau » pour le terminer.",
  },
  refereesChanged: {
    title: 'Arbitres remplacés',
    inItReplaced: '{old} combat dans {unit} : {new} arbitre à sa place.',
    inItEmpty: "{old} combat dans {unit}. Personne n'est libre : une place est vide.",
    inItStarted: "{old} combat dans {unit}, qui a déjà commencé. Changez l'arbitre à la main.",
    inItNoPlace:
      '{old} combat dans {unit}. Le poste a été retiré des réglages Effectif : personne ne prend sa place.',
    thenReplaced: "{old} combat à l'heure de {unit} : {new} arbitre à sa place.",
    thenEmpty: "{old} combat à l'heure de {unit}. Personne n'est libre : une place est vide.",
    thenStarted:
      "{old} combat à l'heure de {unit}, qui a déjà commencé. Changez l'arbitre à la main.",
    thenNoPlace:
      "{old} combat à l'heure de {unit}. Le poste a été retiré des réglages Effectif : personne ne prend sa place.",
    more: 'Et {count} de plus.',
    aReferee: 'Un arbitre',
  },
  refereeCheckFailed: {
    title: 'Vérifiez les arbitres',
    body: "De nouveaux noms sont entrés dans des combats, et MyClash n'a pas pu vérifier les arbitres. Ouvrez les affectations des arbitres : un conflit y est en rouge.",
  },
  refereeDutyRemoved: {
    title: "Affectation d'arbitrage retirée",
    body: "Vous n'arbitrez plus {unit} : vous combattez à ce moment-là.",
  },
  refereeDutyMoved: {
    title: "Affectation d'arbitrage déplacée",
    startsAt: 'Nouvel horaire : votre arbitrage, {unit}, commence à {when}.',
    startsOn: 'Nouvel horaire : votre arbitrage, {unit}, commence le {when}.',
    continuesAt: 'Nouvel horaire : votre arbitrage, {unit}, reprend à {when}.',
    continuesOn: 'Nouvel horaire : votre arbitrage, {unit}, reprend le {when}.',
    noTime: "Déplacé : votre arbitrage, {unit}. Le nouvel horaire n'est pas encore fixé.",
  },
  swissRound: {
    title: '{tournament} — ronde {round}',
    subject: '{tournament} : appariements de la ronde {round}',
    bye: "Ronde {round} : vous n'avez pas d'adversaire (exemption).",
    pairings: 'Les appariements de la ronde {round} sont publiés.',
    face: 'Ronde {round} : vous affrontez {opponent}.',
    faceOn: 'Ronde {round} : vous affrontez {opponent} sur {piste}.',
    nextOpponent: 'votre prochain adversaire',
  },
  poolRound: {
    title: '{tournament} — tour de poules {round}',
    subject: '{tournament} : le tour de poules {round} est tiré',
    goOn: 'Vous passez au tour de poules {round} : {pool}.',
    goOnOn: 'Vous passez au tour de poules {round} : {pool}, {piste}.',
    goOnWhen: 'Vous passez au tour de poules {round} : {pool}, {when}.',
    goOnOnWhen: 'Vous passez au tour de poules {round} : {pool}, {piste}, {when}.',
    over: 'Le tour de poules {before} est terminé : vous êtes {place} sur {count}.',
    teamGoOn: 'Votre équipe {team} passe au tour de poules {round} : {pool}.',
    teamGoOnOn: 'Votre équipe {team} passe au tour de poules {round} : {pool}, {piste}.',
    teamGoOnWhen: 'Votre équipe {team} passe au tour de poules {round} : {pool}, {when}.',
    teamGoOnOnWhen:
      'Votre équipe {team} passe au tour de poules {round} : {pool}, {piste}, {when}.',
    teamOver:
      'Le tour de poules {before} est terminé : votre équipe {team} est {place} sur {count}.',
    poolUpper: '{pool} (niveau supérieur)',
    poolLower: '{pool} (niveau inférieur)',
  },
  newEvent: {
    subject: '{organiser} a publié {event}',
    anOrganiser: 'Un organisateur',
  },
  matchStarting: {
    title: 'Combat imminent',
    body: '{bout} commence bientôt.',
    yourMatch: 'Votre combat',
  },
  matchLate: {
    title: 'Votre piste a du retard',
    body: '{piste} a du retard : {before} combats avant le vôtre. Nous vous préviendrons quand ce sera votre tour.',
    yourPiste: 'Votre piste',
  },
  matchNext: {
    title: 'Votre combat est le prochain',
    body: 'Prochain combat sur {piste}, le vôtre : {bout}.',
    yourPiste: 'votre piste',
    yourMatch: 'votre combat',
  },
  followLate: {
    title: 'Combattant suivi : la piste a du retard',
    body: '{fighter} combat plus tard que prévu : {piste} a du retard, {before} combats avant. Nous vous préviendrons quand ce sera son tour.',
    aFighter: 'Un combattant suivi',
    theirPiste: 'sa piste',
  },
  followNext: {
    title: 'Combattant suivi : bientôt son tour',
    body: 'Prochain combat sur {piste}, avec {fighter} : {bout}.',
    aFighter: 'un combattant suivi',
    theirPiste: 'sa piste',
    theirMatch: 'son combat',
  },
  refereeLate: {
    title: 'Votre arbitrage : la piste a du retard',
    body: 'Votre arbitrage ({role}) commence plus tard que prévu : {piste} a du retard, {before} combats avant. Nous vous préviendrons quand ce sera votre tour.',
    bodyForBout:
      'Votre arbitrage ({role}, {bout}) commence plus tard que prévu : {piste} a du retard, {before} combats avant. Nous vous préviendrons quand ce sera votre tour.',
    yourDuty: 'arbitre',
    yourPiste: 'votre piste',
  },
  refereeNext: {
    title: 'Votre arbitrage est le prochain',
    body: 'Votre arbitrage ({role}) est le prochain sur {piste}.',
    bodyForBout: 'Votre arbitrage ({role}, {bout}) est le prochain sur {piste}.',
    yourDuty: 'arbitre',
    yourPiste: 'votre piste',
  },
  followRefereeLate: {
    title: 'Arbitre suivi : la piste a du retard',
    body: '{referee} officie plus tard que prévu : {piste} a du retard, {before} combats avant. Nous vous préviendrons quand ce sera son tour.',
    bodyForBout:
      '{referee} officie plus tard que prévu ({bout}) : {piste} a du retard, {before} combats avant. Nous vous préviendrons quand ce sera son tour.',
    aReferee: 'Un arbitre suivi',
    theirPiste: 'sa piste',
  },
  followRefereeNext: {
    title: 'Arbitre suivi : bientôt son tour',
    body: '{referee} officie au prochain combat sur {piste}.',
    bodyForBout: '{referee} officie au prochain combat sur {piste} : {bout}.',
    aReferee: 'Un arbitre suivi',
    theirPiste: 'sa piste',
  },
  workshopStarting: {
    title: 'Atelier imminent',
    body: '{workshop} commence bientôt.',
    yourWorkshop: 'Votre atelier',
  },
  refereeStarting: {
    title: 'Arbitrage imminent',
    body: 'Bientôt : {role}.',
    bodyForBout: 'Bientôt : {role}, {bout}.',
    yourDuty: "votre affectation d'arbitrage",
  },
  followMatch: {
    title: 'Un combattant suivi combat bientôt',
    body: '{fighter} combat dans {minutes} min - {bout} contre {opponent} sur {piste}.',
    aFighter: 'Un combattant suivi',
    anOpponent: 'un adversaire',
    aMatch: 'Combat',
    theirPiste: 'sa piste',
  },
  followReferee: {
    title: 'Un arbitre suivi officie bientôt',
    body: '{referee} officie dans {minutes} min.',
    bodyBout: '{referee} officie dans {minutes} min - {bout}.',
    bodyPiste: '{referee} officie dans {minutes} min sur {piste}.',
    bodyBoutPiste: '{referee} officie dans {minutes} min - {bout} sur {piste}.',
    aReferee: 'Un arbitre suivi',
  },
  followWorkshop: {
    title: "L'atelier d'un instructeur suivi commence bientôt",
    body: '{workshop} avec {instructor} commence dans {minutes} min.',
    aWorkshop: 'Un atelier',
    anInstructor: 'un instructeur suivi',
  },
  correctionRejected: {
    title: 'Demande de correction refusée',
    hitChanged:
      'Un administrateur a modifié cet échange. Refaites une demande si le nouvel échange est faux lui aussi.',
    boutReset: 'Ce combat a été remis à zéro et sera rejoué : votre demande est close.',
  },
  correctionRequest: {
    noReason: 'Aucune raison donnée',
  },
  correctionApproved: {
    title: 'Demande de correction approuvée',
    body: 'La correction demandée a été faite.',
  },
  sparRequestReceived: {
    title: 'Nouvelle demande de spar',
    body: 'Ouvrez FightBook pour répondre.',
  },
  sparAgreed: {
    title: 'Spar accepté',
    body: 'Votre demande de spar a été acceptée. Elle est dans Mes spars.',
  },
  sparStarting: {
    title: 'Spar bientôt',
    body: 'Votre spar commence dans 10 minutes.',
  },
  sparCancelled: {
    title: 'Spar annulé',
    body: 'Un spar que vous aviez accepté a été annulé.',
  },
  sparFlagRaised: {
    title: 'Un signalement de sécurité à examiner',
    body: 'Un combattant a signalé un problème de sécurité sur un spar.',
  },
  sparMarkedDone: {
    title: 'Un spar a été marqué comme fait',
    body: "Vous pouvez l'annuler jusqu'à deux jours après le jour du spar.",
  },
  sparCallAnswered: {
    title: 'Quelqu’un répond présent à votre appel ouvert',
    body: 'Ouvrez FightBook pour choisir avec qui faire le spar.',
  },
  sparCallPicked: {
    title: 'Votre réponse a été retenue',
    body: 'Le spar est dans Mes spars.',
  },
} as const satisfies DeepString<typeof enNotices>;
