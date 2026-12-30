import type { DeepString } from '../../message-tree.js';
import type { pad as enPad } from '../en/pad.js';

// Locked to EN's exact shape: a missing or extra key is a tsc error here,
// which is the guarantee the single-file `satisfies Messages` used to give.
export const pad = {
  quarantine: {
    boutSideMissing:
      "Conservée ici, pas perdue : cet assaut attendait un combattant. Réessayez quand les deux combattants sont sur l'assaut, ou supprimez-la.",
    databaseRefused:
      'Conservée ici, pas perdue : la base de données du serveur a refusé cette saisie. Réessayez. Si elle est encore refusée, demandez à un organisateur avant de la supprimer.',
    sequenceTaken:
      "Conservée ici, pas perdue : une autre saisie de cet assaut porte déjà son numéro. Réessayez : la tablette relit l'assaut et lui donne un nouveau numéro.",
    boutGone:
      "Conservée ici, pas perdue : cet assaut n'existe plus sur le serveur. Demandez à un organisateur avant de la supprimer.",
    entryIdTaken:
      "Conservée ici, pas perdue : une autre saisie du serveur porte déjà son identifiant. Un nouvel essai ne peut pas l'enregistrer. Ressaisissez-la à la main, puis supprimez-la.",
    notASide:
      "Conservée ici, pas perdue : le combattant ou l'équipe qu'elle désigne n'est plus sur cet assaut. Réessayez si ce côté revient sur l'assaut. Sinon, si elle compte encore, ressaisissez-la pour le bon côté, puis supprimez-la.",
    noPenaltyRules:
      "Conservée ici, pas perdue : le serveur n'a pas de règles de pénalité pour cet assaut. Demandez à un organisateur de les choisir, puis réessayez.",
    typeLineup: 'Changement de combattant',
    lineupWho: '{team} : {name} au poste {position}',
    lineupWhoEmpty: '{team} : combattant {position}',
    discardLineupTitle: 'Supprimer ce changement de combattant ?',
    discardLineupBody:
      "Cela supprime un changement de combattant enregistré sur cette tablette. Il n'atteindra jamais le serveur. Aucune saisie de son assaut n'attend derrière lui. S'il compte encore, refaites le changement.",
    lineupNotASide:
      "Conservé ici, pas perdu : cette équipe n'est plus sur cet assaut. Réessayez si l'équipe revient sur cet assaut, ou supprimez-le.",
    lineupBeforeReset:
      "Ce changement de combattant a été fait avant la remise à zéro de l'assaut : le serveur ne l'a pas accepté. Il appartient au combat annulé. Supprimez-le.",
    lineupTooOld:
      "Ce changement de combattant a été fait plus d'un jour avant son envoi : le serveur ne l'a pas accepté. Supprimez-le.",
    lineupDamaged:
      "Ce changement de combattant n'a pas pu être lu sur cette tablette. Supprimez-le, puis choisissez à nouveau.",
    lineupRefused:
      "Conservé ici, pas perdu : le serveur n'a pas accepté ce changement de combattant. Réessayez, ou supprimez-le et refaites le changement.",
    typeOrders: 'Ordres déclarés',
    ordersAlreadyDeclared:
      "Les ordres de cet assaut ont déjà été saisis sur une autre tablette. Supprimez ceux-ci : l'assaut suit les ordres du serveur.",
    ordersBoutStarted:
      "Ces ordres sont arrivés au serveur après le début de l'assaut : il a gardé les ordres qu'il avait. Supprimez ceux-ci.",
    ordersNotASide:
      "Une équipe de ces ordres n'est plus sur cet assaut. Supprimez-les, puis saisissez de nouveau les ordres avant le début.",
    ordersIncomplete:
      "Ces ordres ne donnent pas chaque numéro une fois, ou nomment une personne hors de l'équipe. Supprimez-les, puis saisissez de nouveau les ordres avant le début.",
    ordersAskAnOrganiser:
      "Le serveur n'a pas accepté ces ordres. Supprimez-les, puis demandez à un organisateur.",
    ordersRefused:
      "Le serveur n'a pas accepté ces ordres. Supprimez-les, puis saisissez de nouveau les ordres avant le début.",
    discardOrdersTitle: 'Supprimer ces ordres ?',
    discardOrdersBody:
      "Les ordres restent tels que le serveur les garde. Saisissez-les de nouveau avant le début s'ils sont faux.",
  },
  lice: {
    entryRefused:
      "UN CHANGEMENT DE COMBATTANT OU LES ORDRES N'ONT PAS ÉTÉ ENREGISTRÉS. OUVREZ EXAMINER",
  },
  whoStarts: {
    title: 'Qui commence ?',
    titleRound: 'Qui commence la manche {round} ?',
    reserveAs: 'Remplaçant · entre au poste {position}',
    pickEach: 'Choisissez qui commence pour chaque équipe.',
    confirm: 'Valider',
  },
  duel: {
    whoFights: 'Qui combat ? Duel {n} sur {total}',
    whoFightsExtra: 'Qui combat le duel supplémentaire ?',
    fought: 'a combattu le duel {n}',
    pickEach: 'Choisissez qui combat pour chaque équipe.',
    wrongFighter: 'Mauvais combattant',
    wrongFighterFor: 'Mauvais combattant pour {team}',
    wrongFighterTitle: 'Mauvais combattant · {team} · duel {n}',
    wrongFighterExtraTitle: 'Mauvais combattant · {team} · duel supplémentaire',
    wrongFighterHelp: "Seulement un membre qui n'a pas encore combattu.",
    wrongFighterExtraHelp: 'Tout membre peut combattre le duel supplémentaire.',
    lost: 'Duel perdu',
    lostFor: 'Duel perdu pour {team}',
    lostConfirm: '{team} perd le duel {n}. Le match continue.',
    lostConfirmEnds: '{team} perd le duel {n}. Le match se termine.',
    lostConfirmExtra: '{team} perd le duel supplémentaire. Le match se termine.',
    noFighter: 'Duel perdu : aucun combattant',
    bothMissing: 'Personne dans aucune équipe : duel nul',
  },
  blind: {
    enterOrders: 'Saisir les ordres',
    orders: 'Ordres',
    firstTitle: 'Rouge : ordre de {team}',
    secondTitle: 'Bleu : ordre de {team}',
    number: 'Numéro {position}',
    who: 'Qui combat en numéro {position}',
    moveUp: 'Monter {name}',
    moveDown: 'Descendre {name}',
    confirm: 'Valider',
    hidden: 'Le premier ordre est saisi. Passez la tablette au capitaine de {team}.',
    next: 'Suivant',
    revealTitle: 'Ordres déclarés',
    enterAgain: 'Saisir de nouveau',
    startWithout: 'Commencer sans ordres',
    start: 'Commencer',
    close: 'Fermer',
    elsewhere: 'Ces ordres ont déjà été saisis. La tablette les affiche maintenant.',
  },
  presentation: {
    title: 'Présentation sur le grand écran',
    present: 'Présenter les combattants',
    presentTeams: 'Présenter les équipes',
    onScreen: "À l'écran : {name}",
    next: 'Suivant : {name}',
    versus: 'VS',
    comparison: 'comparaison',
    declaredOrders: 'ordres déclarés',
    back: 'Retour',
    stop: 'Arrêter',
    needsNetwork: 'La présentation a besoin du réseau.',
    started: 'Cet assaut a commencé, ou il est verrouillé.',
    noAnswer: "Le serveur n'a pas répondu. Réessayez.",
    notOffered: "Cet assaut n'est plus présenté.",
  },
  changeFighter: {
    button: 'Changer de combattant',
    buttonFor: 'Changer de combattant pour {team}',
    title: 'Changer de combattant · {team}',
    pick: 'Choisissez qui entre.',
  },
  // Brouillon (slice 3a) : le signal de changement d'un tournoi par équipes.
  swap: {
    due: 'Changement dû',
    dueFor: 'Changement dû pour {team} : changer de combattant',
    done: 'Changement fait',
    doneFor: 'Changement fait pour {team}',
    notSaved: "Le changement n'a pas été noté sur cette tablette. Réessayez.",
    nowFor: '{team} : changement maintenant',
    swap: 'Changer',
    notNow: 'Pas maintenant',
    back: 'Retour',
    // Brouillon (slice 3b) : le refus de « Fin du match » sous la règle du survivant.
    survivorNotOver: "Aucune équipe n'est encore éliminée. Continuez l'assaut.",
  },
  gear: {
    onPiste: 'En piste :',
  },
  match: {
    waitingForFighter:
      "En attente d'un combattant. Cet assaut n'accepte ni démarrage, ni touche, ni carton, ni inversion des couleurs tant que les deux côtés ne sont pas connus.",
  },
  corrections: {
    boutSideMissing: 'Cet assaut attend un combattant. Réessayez une fois les deux côtés connus.',
    heldByForfeit:
      'Un forfait ou une décision tient cet assaut. Rouvrir l’assaut annule une décision. Pour un forfait, demandez à un organisateur. Puis réessayez.',
    alreadyClosed:
      "Cet assaut est déjà terminé ou annulé. Rechargez l'assaut pour voir où il en est.",
    clockRefused:
      'Le chrono ne peut pas faire cela maintenant : il a peut-être été modifié sur un autre appareil. Vérifiez le chrono.',
    boutGone: 'Le serveur ne trouve pas cet assaut. Revenez à la liste des assauts.',
    entryGone: "Cette saisie n'est plus sur le serveur. Rechargez l'assaut.",
    alreadyVoided: "Cette saisie est déjà annulée. Rechargez l'assaut.",
    notASide: "Ce combattant ou cette équipe n'est plus sur cet assaut. Rechargez l'assaut.",
  },
} as const satisfies DeepString<typeof enPad>;
