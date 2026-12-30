import type { DeepString } from '../../message-tree.js';
import type { scoring as enScoring } from '../en/scoring.js';

// Locked to EN's exact shape: a missing or extra key is a tsc error here,
// which is the guarantee the single-file `satisfies Messages` used to give.
export const scoring = {
  scoreboard: {
    loading: 'Chargement du tableau de score...',
    loadError: 'Impossible de charger les données du tableau de score ({status}).',
    swapSides: '⇄ Inverser les côtés',
    fullscreen: 'Plein écran',
    exitFullscreen: 'Quitter le plein écran',
    matchEnded: 'Assaut terminé',
    nextMatchIn: 'Prochain assaut dans {seconds}…',
    lastMatchOnLice: 'Dernier assaut sur cette lice',
  },
  login: {
    checkEmailTitle: 'Vérifiez votre email',
    checkEmailPrefix: 'Nous avons envoyé un lien de connexion à',
    checkEmailSuffix: 'Cliquez dessus pour accéder à vos affectations de lice.',
    linkExpires: 'Le lien expire dans 1 heure.',
    title: 'MyClash Staff',
    staffAccess: 'Accès staff',
    emailAddress: 'Adresse email',
    emailPlaceholder: 'vous@example.com',
    sending: 'Envoi...',
    sendLoginLink: 'Envoyer le lien de connexion',
    localStaffAccess: 'Compte local staff',
    eventIdentifier: "Code de l'événement",
    eventIdentifierPlaceholder: 'fal-2026',
    username: 'Identifiant',
    pin: 'PIN',
    signInWithPin: 'Connexion PIN',
    signingIn: 'Connexion...',
    localLoginError: 'Connexion impossible avec cet événement, cet identifiant et ce PIN.',
    errors: {
      noEvent: "Choisissez d'abord votre événement.",
      wrongPin: 'Identifiant ou PIN incorrect. Vérifiez les deux et réessayez.',
      tooManyTries:
        "Trop d'essais pour ce compte. Ne retapez pas le PIN : attendez, jusqu'à une heure, ou demandez à un organisateur.",
      eventNotFound:
        "Cet événement est introuvable. Vérifiez le code de l'événement, ou demandez à un organisateur.",
      closed:
        'Ce compte ou cet événement est fermé à la connexion staff. Demandez à un organisateur.',
      serverFault:
        "Le serveur a un problème. Votre PIN n'a pas été vérifié. Réessayez dans une minute.",
      emailRefused: 'Cette adresse email a été refusée. Vérifiez-la et réessayez.',
      linkNotSent: "Le lien de connexion n'a pas été envoyé. Réessayez dans une minute.",
      tooManyLinks:
        "Trop de liens de connexion ont été demandés depuis ce lieu. Attendez, jusqu'à une heure, avant d'en redemander un.",
    },
    accountAccess: 'Compte MyClash',
    accountAccessHint:
      'Pour les organisateurs. Le lien ouvre l’application des organisateurs. Un bénévole se connecte avec le PIN, au-dessus.',
    useAnotherAddress: 'Utiliser une autre adresse',
    unsentOne:
      "Cette tablette contient 1 saisie non envoyée. Elle sera envoyée dès que vous vous connectez et ouvrez un assaut. Si l'événement est terminé, prévenez un organisateur.",
    unsentMany:
      "Cette tablette contient {count} saisies non envoyées. Elles seront envoyées dès que vous vous connectez et ouvrez un assaut. Si l'événement est terminé, prévenez un organisateur.",
    picker: {
      label: 'Événement',
      tabsLabel: 'Quels événements afficher',
      live: 'En cours',
      upcoming: 'À venir',
      ended: 'Terminés',
      loading: 'Recherche des événements...',
      empty:
        "Aucun événement n'est encore configuré pour la connexion staff. Saisissez le code de l'événement à la place.",
      emptyTab: "Rien ici — regardez l'autre onglet.",
      lastUsed: 'Dernier utilisé',
      noDate: 'Sans date',
      badgeTest: 'Test',
      badgeClub: 'Club',
      badgeDraft: 'Brouillon',
    },
  },
  banner: {
    // Sorti de `lice` en même temps que le bouton : il appartient maintenant à
    // tous les écrans du staff, pas au seul choix de lice.
    logout: 'Se déconnecter',
    logoutConfirm: 'Se déconnecter ?',
    logoutCancel: 'Rester',
  },
  access: {
    wrongRoleTitle: 'Mauvais compte pour cet écran',
    wrongRoleBody:
      "Ce compte staff est prévu pour une autre tâche, donc rien ne sera enregistré ici. Allez à l'écran qu'il peut utiliser, ou connectez-vous avec le bon compte.",
    wrongRoleAction: 'Aller à mon écran',
  },
  desk: {
    title: 'Accueil',
    searchPlaceholder: 'Rechercher un nom',
    loading: 'Chargement...',
    noResults: 'Personne ne correspond à ce nom.',
    noClub: 'Sans club',
    markArrived: 'Arrivé',
    notArrived: 'Pas arrivé',
    undo: 'Annuler',
    // Une personne arrivée un jour précédent de l'événement (décision 547).
    arrivedToday: "Arrivé aujourd'hui",
    tabAll: 'Tous',
    tabArrived: 'Arrivés',
    tabNotArrived: 'Pas arrivés',
    tabsLabel: 'Filtrer la liste',
    // Le retour depuis la lecture des QR. Toujours nécessaire après la
    // transformation de l'écran des absents en onglet.
    backToDesk: 'Accueil',
    // Partagé par les deux postes — le contrôle du matériel lit déjà ce groupe
    // pour la recherche, le chargement et l'absence de résultat.
    noResultsInTab: 'Personne sur cet onglet ne correspond à ce nom — {count} ailleurs.',
    showAllMatches: 'Voir tous les résultats',
    truncated:
      "Les {count} premiers combattants sont affichés. Cet événement dépasse ce qu'un écran peut tenir.",
    everyoneArrived: 'Tout le monde est arrivé.',
    notScheduled: 'Pas encore programmé',
    actionError: "L'enregistrement a échoué. Réessayez.",
    loadError: 'La liste des personnes n’a pas pu être chargée.',
  },
  drill: {
    start: "S'entraîner hors ligne",
    explain:
      "Lance un exercice de deux minutes pendant lequel cette tablette n'envoie aucune saisie de match, pour découvrir l'écran hors ligne avant que ce soit nécessaire. Les touches, les cartons et les actions sur le chrono, les manches et la prolongation sont réellement mis en file et partent à la fin. Une correction qui a besoin du serveur reçoit « pas de connexion ».",
    blocked:
      "Terminez d'abord la synchronisation - un exercice par-dessus un vrai problème est illisible.",
    banner:
      "Exercice hors ligne - {seconds}s restantes. Les saisies sont en file, rien n'est perdu.",
    end: "Terminer l'exercice",
  },
  otherTablet:
    'Une autre tablette marque cette lice. Gardez une tablette par lice : un appui sur le chrono peut passer dans Examiner.',
  call: {
    button: 'Appeler',
    buttonLabel: 'Appeler la salle de contrôle',
    title: 'Appeler la salle de contrôle',
    intro:
      "Les organisateurs voient votre appel dans leur salle de contrôle jusqu'à ce que l'un d'eux y réponde.",
    reason: { medic: 'Médecin', head_ref: 'Arbitre principal', dispute: 'Litige' },
    sending: 'Appel en cours…',
    close: 'Fermer',
    outcome: {
      sent: 'Appel envoyé. La salle de contrôle le voit.',
      offline: 'Non envoyé : pas de réseau. Appelez de vive voix ou par téléphone.',
      refused: "Non envoyé : le serveur a refusé l'appel. Appelez de vive voix ou par téléphone.",
    },
  },
  scan: {
    undone: 'Annulé',
    open: 'Scanner un QR',
    title: 'Scanner un pass',
    waiting: 'Visez un pass avec la caméra. Les scans s’empilent ici.',
    viewfinderLabel: 'Viseur de la caméra',
    useSearch: 'Rechercher par nom',
    cameraFallback: 'La recherche par nom fonctionne toujours — rien ne dépend de la caméra.',
    errorUnknown: 'Ce pass n’est pas pour cet événement.',
    errorExpired: 'Ce pass a expiré.',
    errorForbidden: 'Ce compte ne peut pas tenir l’accueil.',
    errorOffline: 'Hors ligne — ce scan n’a pas été enregistré.',
    errorMaintenance:
      'MyClash est en maintenance — ce scan n’a pas été enregistré. Réessayez dans un instant.',
    errorFailed: 'Ce scan a échoué. Réessayez.',
  },
  gear: {
    saving: 'Enregistrement…',
    title: 'Contrôle du matériel',
    tabAll: 'Tous',
    tabUnchecked: 'À contrôler',
    tabPass: 'Conformes',
    tabConditional: 'Sous réserve',
    tabFail: 'Refusés',
    tabsLabel: 'Filtrer la liste',
    standingUnchecked: 'À contrôler',
    standingPass: 'Conforme',
    standingConditional: 'Sous réserve',
    standingFail: 'Refusé',
    notChecked: 'Non contrôlé',
    resultPass: 'Conforme',
    resultFail: 'Refusé',
    resultConditional: 'Sous réserve',
    recheck: 'Recontrôler',
    conditionalPrompt: 'Sous réserve — que faut-il corriger ? (obligatoire)',
    saveConditional: 'Enregistrer la réserve',
    cancel: 'Annuler',
    noWeapons:
      'Aucune arme identifiée pour ce combattant — vérifiez ses inscriptions aux tournois.',
    padLabel: 'Matériel',
    // A team side of the pad's gear line (rulings 1113, 1136).
    reserveName: '{name} (Remplaçant)',
    noNamesYet: '{team} · aucun nom pour l’instant',
  },
  photos: {
    title: 'Photos',
    refresh: 'Actualiser',
    tabsLabel: 'File des photos',
    waiting: 'En attente ({count})',
    all: 'Toutes',
    emptyWaiting: 'Aucune photo en attente.',
    empty: 'Aucune photo pour l’instant.',
    approve: 'Approuver',
    approved: 'Approuvée',
    delete: 'Supprimer',
    cancel: 'Annuler',
    deleteTitle: 'Supprimer cette photo ?',
    deleteDescription: 'Elle est retirée pour tout le monde, avec son image. C’est définitif.',
    alreadyDeleted: 'Cette photo a déjà été supprimée.',
    eventClosed: 'Cet événement est archivé : ses photos ne peuvent plus être modérées ici.',
    noName: 'Sans nom',
    photoAlt: 'Une photo envoyée à l’événement',
    imageUnavailable: 'Image indisponible',
    loadMore: 'Afficher plus',
    reported: 'Signalées ({count})',
    emptyReported: 'Aucune photo n’est signalée.',
    reportCount: 'Signalements : {count}',
    reportComments: 'Commentaires des signalements',
    keep: 'Conserver',
    loadError: 'Impossible de charger les photos. Vérifiez la connexion et actualisez.',
    actionError: 'L’action n’a pas été enregistrée. Actualisez et réessayez.',
  },
  // "Match actions": points the head referee adds or takes by hand (ruling 2054).
  scoreCorrection: {
    title: 'Corriger le score',
    hint: 'Ajoute ou retire des points à un côté. Ce n’est jamais compté comme une touche.',
    fewer: 'Un point de moins',
    more: 'Un point de plus',
    preview: '{name} : {from} → {to}',
    confirm: 'Corriger le score',
    offline:
      'Une correction faite maintenant est gardée sur cette tablette et envoyée au retour de la connexion.',
    notStarted: 'L’assaut n’est pas commencé : il n’y a pas encore de score à corriger.',
    recordHolds:
      'Un forfait ou une décision tient cet assaut. Rouvrir l’assaut annule une décision. Pour un forfait, demandez à un organisateur.',
    wiped: 'La limite de doubles a mis les deux scores à zéro. Une correction ne changerait rien.',
    alreadySaved:
      'La correction précédente est bien arrivée au serveur : elle est dans le score. Ne corrigez de nouveau que si le score est encore faux.',
    closedRound:
      'Cette correction changerait le vainqueur d’une manche close : elle n’a pas été appliquée. L’arbitre principal peut décider du vainqueur de l’assaut ci-dessous.',
    endedOffline: 'L’assaut est terminé : corriger son score demande la connexion.',
    endedWaits:
      'Cette tablette garde encore des saisies de cet assaut. Elles doivent arriver au serveur avant de corriger le score.',
  },
  // "Match actions": the head referee says who wins (rulings 2055, 2056).
  decision: {
    title: 'Décider du vainqueur',
    hint: 'Pour l’arbitre principal. Le score reste {red}–{blue}. L’assaut se termine et les organisateurs sont prévenus.',
    winner: 'Vainqueur',
    reason: 'Motif (obligatoire)',
    confirm: 'Victoire de {name}',
    askTitle: 'Décider du vainqueur ?',
    askBody:
      '{name} gagne cet assaut par décision de l’arbitre principal. Le score reste {red}–{blue} et l’assaut se termine.',
    entriesWait:
      'Cette tablette garde encore des saisies de cet assaut qui ne sont pas arrivées au serveur. Envoyez-les, ou traitez-les dans les touches refusées, puis décidez.',
    notStarted: 'L’assaut n’est pas commencé : il n’y a encore rien à décider.',
    recordHolds: 'Un forfait ou une décision donne déjà le résultat de cet assaut.',
    offline: 'Décider du vainqueur demande la connexion.',
    failed: 'La décision n’a pas pu être enregistrée. Réessayez.',
    reopenTitle: 'Rouvrir cet assaut ?',
    undoneByReopen:
      'Le résultat de cet assaut a été décidé à la main. Rouvrir l’assaut l’annule. Si la table a décidé du vainqueur, les organisateurs sont prévenus.',
    undoneByReset:
      'Le résultat de cet assaut a été décidé à la main. Une réinitialisation l’annule. Si la table a décidé du vainqueur, les organisateurs sont prévenus.',
  },
  quarantine: {
    title: 'Touches refusées par le serveur',
    intro:
      'Ces touches ont été marquées sur cette tablette mais le serveur les a refusées. Elles sont conservées ici, pas perdues. Réessayez une fois la cause levée, ou supprimez celle que vous avez déjà ressaisie à la main.',
    empty: 'Aucune touche en attente.',
    retry: 'Réessayer',
    discard: 'Supprimer',
    discardTitle: 'Supprimer cette touche ?',
    discardBody:
      "Cela supprime définitivement une touche marquée par un arbitre. Ne le faites que si vous l'avez déjà ressaisie à la main, sinon elle n'atteindra jamais les résultats. Les saisies de son assaut qui attendent derrière sont alors envoyées sans elle.",
    discardConfirm: 'Supprimer définitivement',
    typeClean: 'Touche nette',
    typeAfterblow: 'Coup double retardé',
    typeDouble: 'Double',
    typeNoExchange: "Pas d'échange",
    typePenalty: 'Pénalité',
    typeProtest: 'Réclamation',
    typeCorrection: 'Correction du score',
    correctionFor: '{who} {points}',
    correctionLaterBout:
      'Un assaut suivant a déjà été disputé à partir de ce résultat : le serveur n’a pas accepté cette correction du score. Supprimez-la, puis demandez à un organisateur.',
    correctionRecordHolds:
      'Un forfait ou une décision tient cet assaut : le serveur n’a pas accepté cette correction du score. Rouvrir l’assaut annule une décision ; pour un forfait, demandez à un organisateur. Puis réessayez, ou supprimez-la.',
    discardCorrectionTitle: 'Supprimer cette correction du score ?',
    discardCorrectionBody:
      'Cela supprime une correction du score demandée par l’arbitre principal. Elle n’arrivera jamais dans les résultats. Les saisies de son assaut qui attendent derrière sont alors envoyées sans elle.',
    typeUnknown: 'Entrée en attente',
    scored: '{who} marque {points}',
    scoredAfterblow: '{who} marque {points}, le coup double retardé {afterblow}',
    cardAgainst: 'Contre {who}',
    protestBy: 'Réclamation de {who}',
    eventOver:
      "Cet événement est terminé : le serveur n'a pas accepté cette saisie. Elle est conservée ici, pas perdue. Adressez-vous à un organisateur.",
    notAllowed:
      "Cette tablette n'est pas autorisée à arbitrer cet assaut : le serveur n'a pas accepté cette saisie. Elle est conservée ici, pas perdue. Adressez-vous à un organisateur, puis réessayez.",
    scoredBeforeReset:
      "Cette saisie a été marquée avant la remise à zéro de l'assaut : le serveur ne l'a pas acceptée. Elle appartient au combat annulé. Supprimez-la ; si elle compte encore, ressaisissez-la à la main.",
    boutNotStarted:
      "Cet assaut n'est pas commencé, ou il a été remis à zéro après cette saisie. Elle est conservée ici, pas perdue. Démarrez l'assaut puis réessayez, ou supprimez-la.",
    boutLocked:
      "Cet assaut est verrouillé : le serveur n'a pas accepté cette saisie. Elle est conservée ici, pas perdue. Rouvrez l'assaut, puis réessayez.",
    typePressStart: 'Chrono : Démarrer',
    typePressHalt: 'Chrono : Pause',
    typePressResume: 'Chrono : Reprendre',
    typePressEnd: 'Chrono : Terminer le match',
    pressWaitingOne: '1 saisie de cet assaut attend derrière.',
    pressWaitingMany: '{count} saisies de cet assaut attendent derrière.',
    pressBoutCompleted:
      'Cet assaut est terminé : le serveur n’a pas appliqué cette action sur le chrono. Une action sur le chrono envoyée en retard ne rouvre pas un assaut. Supprimez-la.',
    pressOutOfOrder:
      'Le chrono de cet assaut n’était pas dans l’état que cette action demande : il a été modifié ailleurs. Supprimez-la, puis vérifiez le chrono.',
    pressTooOld:
      'Cette action sur le chrono a été faite plus d’un jour avant son envoi : le serveur ne l’a pas appliquée. Supprimez-la.',
    pressBeforeReopen:
      'Cette action sur le chrono a été faite avant la remise en jeu de l’assaut : le serveur ne l’a pas appliquée. Supprimez-la, puis vérifiez le chrono.',
    typeRoundAdvance: 'Démarrer la manche {round}',
    typeRoundEnd: 'Terminer la manche {round}',
    roundNotWaiting:
      'Le serveur n’attend pas le démarrage de cette manche : pour lui, la manche précédente n’est pas terminée, ou une autre manche est en cours. Vérifiez le score et la manche avec la table, puis réessayez ou supprimez-la.',
    roundNotOpen:
      'Cette manche n’est pas la manche en cours sur le serveur : il ne l’a pas terminée. Vérifiez la manche avec la table, puis réessayez ou supprimez-la.',
    roundBoutCompleted:
      'Cet assaut est terminé : le serveur n’a pas appliqué cette action sur la manche. Une action sur la manche envoyée en retard ne rouvre pas un assaut. Supprimez-la.',
    roundTooOld:
      'Cette action sur la manche a été faite plus d’un jour avant son envoi : le serveur ne l’a pas appliquée. Supprimez-la.',
    roundBeforeReset:
      'Cette action sur la manche a été faite avant la remise à zéro de l’assaut : le serveur ne l’a pas appliquée. Elle appartient au combat annulé. Supprimez-la.',
    roundBeforeReopen:
      'Cette action sur la manche a été faite avant la remise en jeu de l’assaut : le serveur ne l’a pas appliquée. Supprimez-la, puis vérifiez la manche avec la table.',
    duelLostNotDuels:
      'Ce match n’est pas une série de duels : le serveur n’a pas appliqué cette action sur la manche. Supprimez-la, puis vérifiez le match avec un organisateur.',
    duelLostBothExtra:
      'Le duel supplémentaire ne peut pas finir sans combattant : le serveur n’a pas appliqué cette action sur la manche. Supprimez-la. Chaque équipe choisit un combattant, ou un organisateur enregistre un forfait.',
    discardRoundTitle: 'Supprimer cette action sur la manche ?',
    discardRoundBody:
      'L’action sur la manche est supprimée. Les saisies de cet assaut qui attendent derrière sont alors envoyées, et le serveur les compte dans la manche qu’il a en cours.',
    levelNotLevel:
      'Pour le serveur, les scores de cet assaut ne sont pas à égalité : il n’a pas appliqué cette étape. Supprimez-la, puis vérifiez le score avec la table.',
    levelStepNotPending:
      'Le serveur n’attend pas cette étape : pour lui, l’assaut n’a pas cette étape à jouer, ou en est à une autre. Supprimez-la, puis vérifiez le chrono avec la table.',
    levelTimeNotFinished:
      'Pour le serveur, le temps de cet assaut n’était pas écoulé à cet appui : il n’a pas appliqué cette étape. Supprimez-la, puis vérifiez le chrono.',
    levelNotApplied:
      'Le serveur n’a pas appliqué cette étape : l’assaut a été terminé, réinitialisé, corrigé ou a avancé entre-temps. Supprimez-la, puis vérifiez l’assaut avec la table.',
    endLevel:
      'Pour le serveur, les scores étaient à égalité à cet appui : il n’a pas terminé. Supprimez cette action, puis vérifiez le score avec la table.',
    discardLevelTitle: 'Supprimer cette étape ?',
    discardLevelBody:
      'L’étape de prolongation ou de mort subite est supprimée. Les saisies de cet assaut qui attendent derrière sont alors envoyées.',
    discardProtestTitle: 'Supprimer cette réclamation ?',
    discardProtestBody:
      'Cette action supprime définitivement une réclamation enregistrée sur cette tablette. Elle n’apparaîtra pas dans l’historique de l’assaut. Les saisies de son assaut qui attendent derrière sont alors envoyées sans elle.',
    discardPressTitle: 'Supprimer cette action sur le chrono ?',
    discardPressBody:
      'L’action sur le chrono est supprimée. Les saisies de cet assaut qui attendent derrière sont alors envoyées sans elle.',
    discardBout: 'Tout supprimer pour cet assaut',
    discardBoutTitle: 'Supprimer les {count} saisies de cet assaut ?',
    discardBoutBody:
      'Cela supprime définitivement de cette tablette les {count} saisies de cet assaut qu’elle détient encore : celles que le serveur a refusées et celles qui attendent derrière. Aucune n’est envoyée, et aucune n’atteindra les résultats. Ne le faites que si vous les avez déjà ressaisies à la main, ou si elles ne doivent pas compter.',
  },
  lice: {
    loadingMatch: "Chargement de l'assaut...",
    loadingAssignments: 'Chargement de vos affectations...',
    loadAssignmentsError: 'Impossible de charger les affectations. Vérifiez la connexion.',
    retry: 'Réessayer',
    noAssignedTitle: 'Aucune lice affectée',
    noAssignedDescription:
      "Aucune lice ne vous est affectée aujourd'hui. Demandez à l'organisateur de vous affecter.",
    yourLices: 'Vos lices',
    selectLice: 'Choisissez une lice pour scorer',
    live: 'LIVE',
    online: 'EN LIGNE',
    offlineQueued: 'HORS LIGNE - échanges en attente locale',
    maintenanceQueued: 'MAINTENANCE - échanges gardés sur cette tablette',
    syncing: 'SYNCHRONISATION',
    syncError: 'ERREUR DE SYNCHRO',
    hitsRefused:
      '{count} TOUCHE{plural} NON ENREGISTRÉE{plural} - LA SUITE DE L’ASSAUT ATTEND. OUVREZ EXAMINER',
    pressRefused: 'UNE ACTION SUR LE CHRONO A ÉTÉ REFUSÉE - SON ASSAUT ATTEND. EXAMINEZ-LA',
    noConnectionToo: 'PAS DE CONNEXION',
    maintenanceToo: 'MAINTENANCE',
    sessionEnded:
      "SESSION TERMINÉE - SAISIES NON ENVOYÉES. RECONNECTEZ-VOUS. SI L'ÉVÉNEMENT EST TERMINÉ, PRÉVENEZ UN ORGANISATEUR",
    accountCannotScore:
      "LE COMPTE CONNECTÉ SUR CETTE TABLETTE N'A PAS DE RÔLE POUR SCORER CET ÉVÉNEMENT - SAISIES NON ENVOYÉES. DÉCONNECTEZ-LE, OU PRÉVENEZ UN ORGANISATEUR",
    pinDisabled:
      'LE COMPTE STAFF DE CETTE TABLETTE EST DÉSACTIVÉ - SAISIES NON ENVOYÉES. PRÉVENEZ UN ORGANISATEUR',
    pinRoleCannotScore:
      'LE COMPTE STAFF DE CETTE TABLETTE A UN RÔLE QUI NE PEUT PAS SCORER - SAISIES NON ENVOYÉES. PRÉVENEZ UN ORGANISATEUR',
    accountCannotScoreNoHits:
      "LE COMPTE CONNECTÉ SUR CETTE TABLETTE N'A PAS DE RÔLE POUR SCORER CET ÉVÉNEMENT. DÉCONNECTEZ-LE, OU PRÉVENEZ UN ORGANISATEUR",
    pinDisabledNoHits: 'LE COMPTE STAFF DE CETTE TABLETTE EST DÉSACTIVÉ. PRÉVENEZ UN ORGANISATEUR',
    pinRoleCannotScoreNoHits:
      'LE COMPTE STAFF DE CETTE TABLETTE A UN RÔLE QUI NE PEUT PAS SCORER. PRÉVENEZ UN ORGANISATEUR',
    signAccountOut: 'Déconnecter ce compte',
    signAccountOutConfirmTitle: 'Déconnecter ce compte ?',
    signAccountOutConfirmBody:
      'Le compte sera déconnecté de tous les sites MyClash sur cette tablette. Une session PIN ouverte sur cette tablette le reste.',
    signAccountOutConfirm: 'Déconnecter',
    reviewRefused: 'Examiner',
    backToMatchList: 'Retour à la liste des assauts',
    red: 'Combattant 1',
    blue: 'Combattant 2',
    vs: 'vs',
    noMatchTitle: 'Aucun assaut en cours',
    noMatchDescription: "En attente de l'attribution d'un assaut à cette lice.",
    externalDisplay: 'Affichage externe',
    matchActions: 'Actions du match',
    nextMatchLabel: 'SUIVANT',
    previousMatchLabel: 'PRÉCÉDENT',
    neighbourBouts: 'Précédent / suivant',
    noNextMatch: 'Aucun assaut suivant',
    listFailed: 'Les assauts de cette lice n’ont pas pu être chargés.',
    listUnreachable:
      'Pas de connexion. Les assauts de cette lice ne sont pas encore chargés. Ils se chargeront au retour du réseau.',
    listFromTablet:
      'Pas de connexion. Voici la liste telle que cette tablette l’a lue {when}. Elle peut ne plus être à jour.',
    allMatches: 'Tous les assauts de cette lice ({count})',
    allMatchesEmpty: 'Aucun assaut sur cette lice pour le moment.',
    refereeLabel: 'Arbitre',
    poolsSection: 'Poules',
    poolRound: 'Tour {round}',
    bracketSection: 'Tableau',
    poolMatchesOnLice: '{onLice} assauts sur {total} sur cette lice',
    poolReferees: 'Arbitres',
    otherMatches: 'Autres assauts',
    poolTable: {
      round: 'Ronde',
      scoreRed: 'Score C1',
      scoreBlue: 'Score C2',
      lice: 'Lice',
      status: 'Statut',
    },
    poolsEmpty: 'Aucune poule pour ce tournoi.',
    bracketEmpty: 'Pas encore de tableau pour ce tournoi.',
    standingsEmpty: 'Aucun résultat pour le moment.',
    standingsRank: '#',
    standingsFighter: 'Combattant',
    contextLoading: 'Chargement...',
    contextLoadError: 'Chargement impossible. Touchez pour réessayer.',
    eventsHeader: 'Historique des échanges',
    historyUnread: 'L’historique de cet assaut n’a pas pu être chargé.',
    exchangesCount: 'Échanges : {count}',
    lastEntry: 'Dernière saisie : {entry}',
    noEntryYet: 'Rien de saisi',
    tookBack: 'Annulé : {entry}',
    tookBackUnnamed: 'Une saisie annulée',
    pending: 'en attente',
    pendingHint: 'Enregistré sur cette tablette — en attente d’envoi au serveur.',
    provisionalScore: 'dont {delta} non envoyés',
    hitNotSaved: 'Non enregistré sur cette tablette. Appuyez de nouveau.',
    provisionalCardIncluded: '{count} carton en attente inclus',
    provisionalCardExcluded: '{count} carton en attente non compté',
    cleanHitsHeader: 'Touche propre',
    pointsLabel: 'Points',
    point: 'point',
    points: 'points',
    afterblowHeader: 'Contre-frappe',
    penaltyButton: 'Pénalité',
    backToHits: 'Retour aux touches',
    penaltySearch: 'Rechercher une pénalité',
    penaltiesNone: 'Aucune entrée de pénalité configurée.',
    penaltiesUnread: 'La liste des pénalités n’a pas pu être chargée.',
    penaltiesNoMatch: 'Aucune pénalité ne correspond à « {query} ».',
    directCardSection: 'Carton direct',
    directCardReason: 'Motif du carton direct',
    directCardConfirmTitle: 'Donner ce carton ?',
    directCardConfirmBody: 'Enregistre une sanction pour {fighter}.',
    directCardConfirm: 'Donner le carton',
    listCardConfirmBody: '{card} pour {fighter} : {penalty}.',
    directCardOffline:
      'Un carton donné maintenant est gardé sur cette tablette et envoyé au retour de la connexion.',
    keysHint:
      'Touches : Espace démarre ou met en pause le chrono · D double · U annuler la dernière saisie',
    doublesCaption: 'Doubles',
    doublesCaptionRound: 'Doubles, cette manche',
    doubleLimitTooltip: "Doubles jusqu'ici, et la limite de l'assaut",
    doubleLimitTooltipRound: "Doubles jusqu'ici dans cette manche, et la limite d'une manche",
    cardCounterTooltip: 'Cartons {card} pour {fighter}',
    eventRowClean: 'Touche propre',
    eventRowDouble: 'Double',
    eventRowNoExchange: 'Aucun échange',
    eventRowCorrection: 'Correction du score',
    eventRowProtest: 'Réclamation {n}',
    undoneProtest: '{protest} de {fighter}',
    protestButtonLabel: "Enregistrer une réclamation de {fighter} ({count} jusqu'ici)",
    protestsChipTooltip: 'Réclamations de {fighter}',
    protestOfferTitle: 'Limite de réclamations dépassée',
    protestOfferBody: 'Donner {penalty} ({card}) à {fighter} ?',
    protestOfferConfirm: 'Donner le carton',
  },
  match: {
    unavailableTitle: 'Assaut indisponible',
    unavailableBody:
      "Cet assaut n'a pas pu être chargé — il a peut-être été supprimé ou reprogrammé.",
    notLoadedTitle: 'Assaut pas encore chargé',
    notLoadedBody: "Le serveur ne répond pas. L'assaut s'ouvrira de lui-même dès qu'il répondra.",
    fromTablet:
      'Pas de connexion. Voici l’assaut tel que cette tablette l’a lu {when}. Le score, les touches et les cartons datent de cette lecture, et peuvent ne plus être à jour. Ce que vous saisissez maintenant, chrono compris, est gardé et envoyé plus tard.',
    scoreUnconfirmed: 'non confirmé',
    reopen: "Rouvrir l'assaut",
    reopening: 'Réouverture...',
    unlockFailed: 'Impossible de rouvrir cet assaut.',
    configFromCache:
      '⚠ Règles de score chargées depuis cette tablette — non confirmées avec le serveur.',
  },
  corrections: {
    onlineOnly: 'Connexion requise',
    locked: 'Verrouillé',
    matchLocked: 'Ce match est verrouillé. Le scoring staff et les corrections sont désactivés.',
    actionFailed: 'Correction impossible.',
    defaultReason: 'Correction arbitre de table',
    clearLastExchange: 'Annuler la dernière saisie',
    clearLastFailed: 'Impossible d’annuler la dernière saisie.',
    clearLastReason: 'Dernière saisie annulée sur la tablette de score',
    blackCardUndoRefused:
      'Ce carton noir ne peut plus être annulé depuis la tablette. Prévenez l’organisateur.',
    earlierUndoRefused:
      'Une annulation précédente a été refusée par le serveur. La saisie est de nouveau dans la liste.',
    earlierUndosRefused:
      '{count} annulations précédentes ont été refusées par le serveur. Les saisies sont de nouveau dans la liste.',
    earlierUndoNotSent:
      'Une annulation précédente n’a pas pu être envoyée. Vérifiez la liste : la saisie y est peut-être de nouveau.',
    earlierUndosNotSent:
      '{count} annulations précédentes n’ont pas pu être envoyées. Vérifiez la liste : les saisies y sont peut-être de nouveau.',
    earlierUndoBoutEnded:
      'Une annulation précédente n’a pas été envoyée : l’assaut est terminé. La saisie est de nouveau dans la liste. Corrigez-la si elle est encore fausse.',
    earlierUndosBoutEnded:
      '{count} annulations précédentes n’ont pas été envoyées : l’assaut est terminé. Les saisies sont de nouveau dans la liste. Corrigez-les si elles sont encore fausses.',
    clearLastSentForReview:
      'L’événement est terminé : votre correction est envoyée pour validation. L’échange reste affiché tant qu’elle n’est pas approuvée.',
    swapColor: 'Inverser les couleurs',
    swapWaitsForHits:
      'Les couleurs n’ont pas été inversées : cette tablette garde encore une touche ou un duel perdu de cet assaut que le serveur n’a pas. Attendez l’envoi, ou réglez la saisie dans « Examiner ».',
    swapSide: 'Inverser les côtés',
    resetMatch: 'Réinitialiser le match',
    adjustSeconds: 'Secondes à ajuster',
    addTime: 'Ajouter du temps',
    subtractTime: 'Retirer du temps',
    selectExchange: 'Sélectionner un échange',
    editAsNoExchange: 'Corriger en aucun échange',
    rewriteConfirmTitle: 'Remplacer cette saisie par « aucun échange » ?',
    rewriteConfirmBody:
      'La saisie {entry} est annulée, et un « aucun échange » prend sa place. Ses points ne comptent plus.',
    reason: 'Raison de correction',
    resetConfirmation: 'Taper RESET MATCH pour réinitialiser',
    resetPhraseMissing:
      'Taper les deux mots RESET MATCH pour activer le bouton. Les majuscules ne comptent pas.',
    dependentsBlockedOne:
      'Un assaut suivant a déjà été combattu. Seul un organisateur peut annuler — demandez-lui.',
    dependentsBlockedMany:
      '{count} assauts suivants ont déjà été combattus. Seul un organisateur peut annuler — demandez-lui.',
    forfeitBlocked:
      "Cet assaut s'est terminé par un forfait qui a retiré le combattant du tournoi, ou le combattant est désormais hors du tournoi. Un organisateur doit d'abord annuler ce forfait.",
    swissRoundAhead:
      'La ronde suisse suivante a déjà été tirée à partir de ce résultat. Seul un organisateur peut annuler maintenant.',
    organiserOnly: "Seul un organisateur peut le faire. Demandez-lui de l'aide.",
    sessionEnded: 'Votre session a pris fin. Reconnectez-vous.',
    offlineRefusal:
      'Pas de connexion. Cette action nécessite le réseau — réessayez une fois reconnecté.',
    maintenanceRefusal:
      'MyClash est en maintenance. Cette action ne peut pas être enregistrée pour le moment — réessayez dans un instant.',
    laterBoutFought:
      "Un assaut suivant a déjà été combattu à partir de ce résultat. Cette correction changerait le vainqueur : elle n'a pas été appliquée.",
    leavesBoutLevel:
      "Cette correction laisserait l'assaut à égalité, et ses règles n'autorisent pas le match nul. Elle n'a pas été appliquée.",
    closedRoundResult:
      "Cette correction changerait le vainqueur d'une manche close. Les manches suivantes ont été disputées à partir de ce résultat : elle n'a pas été appliquée.",
    eventOver:
      'Cet événement est terminé et ses résultats sont clos. Adressez-vous à un organisateur.',
    boutNotStarted: "Cet assaut n'est pas commencé. Démarrez-le, puis réessayez.",
    boutCompletedMeanwhile:
      "Cet assaut vient de se terminer : le chrono n'a pas bougé. Rouvrez-le pour continuer.",
    boutLocked: 'Cet assaut est verrouillé. Rouvrez-le, puis réessayez.',
    accountCannotScore:
      "Le compte connecté sur cette tablette n'a pas de rôle pour scorer cet événement : rien ne sera enregistré. Déconnectez ce compte, ou adressez-vous à un organisateur.",
    pinDisabled:
      'Le compte staff de cette tablette est désactivé : rien ne sera enregistré. Adressez-vous à un organisateur.',
    pinRoleCannotScore:
      'Le compte staff de cette tablette a un rôle qui ne peut pas scorer : rien ne sera enregistré. Adressez-vous à un organisateur.',
  },
  clock: {
    loading: 'Chargement du chrono...',
    loadFailed: 'Impossible de charger le chrono',
    actionFailed: 'Action chrono impossible',
    start: 'Démarrer',
    halt: 'Arrêter',
    resume: 'Reprendre',
    endMatch: 'Terminer le match',
    reset: 'Réinitialiser',
    reopen: 'Rouvrir le match',
    pauseShort: 'Pause',
    totalTime: 'Temps total',
    resetConfirmTitle: 'Réinitialiser le chrono ?',
    resetConfirmBody: 'Le chrono retombe à zéro. Les échanges ne sont pas modifiés.',
    resetConfirmAction: 'Réinitialiser',
    resetConfirmCancel: 'Annuler',
    pressHeld:
      'Le serveur a refusé une action sur le chrono de cet assaut. Le chrono affiche ce que le serveur a.',
    roundHeld: 'Le serveur a refusé une action sur une manche de cet assaut.',
    levelHeld:
      'Le serveur a refusé une étape de prolongation ou de mort subite de cet assaut. Le chrono affiche ce que le serveur a.',
    entryHeld: 'Le serveur a refusé une saisie de cet assaut.',
    pressHeldWaits:
      'Ce que vous saisissez maintenant sur cet assaut attend derrière. Ouvrez Examiner en haut de l’écran.',
  },
  endGuard: {
    title: 'Terminer le match maintenant ?',
    message: "Ni le plafond de points ni le temps n'est atteint.",
  },
  resumeGuard: {
    title: 'Temps écoulé',
    message:
      'Selon le règlement le chrono ne devrait pas être relancé (limite atteinte ou zone de soft clock). Continuer quand même, ou terminer le match ?',
    messageRound:
      'Selon le règlement le chrono ne devrait pas être relancé (limite atteinte ou zone de soft clock). Continuer quand même, ou terminer la manche ?',
    messageDuel:
      'Selon le règlement le chrono ne devrait pas être relancé (limite atteinte ou zone de soft clock). Continuer quand même, ou terminer le duel ?',
    continueAnyway: 'Continuer quand même',
    endMatch: 'Terminer le match',
  },
  result: {
    finalResult: 'Résultat final',
    draw: 'Égalité',
    close: 'Fermer',
    notConfirmed: 'Terminé sur cette tablette. Le serveur ne l’a pas encore confirmé.',
    roundPoints: 'Points par manche :',
    duelPoints: 'Points par duel :',
  },
  boutFlow: {
    title: 'Déroulé du combat',
    ariaLabel: 'Score cumulé de {redName} contre {blueName}, échange par échange',
    axisTime: 'Temps de match',
    axisExchange: 'Échange',
    start: 'Début',
    leadChanges: '{count} changements de leader',
    leadChangesOne: '1 changement de leader',
    leadChangesNone: 'aucun changement de leader',
    longestRun: 'plus longue série {points} pts ({name})',
    longestRunOne: 'plus longue série 1 pt ({name})',
    doublesCount: 'doubles {count}/{max}',
    doubleLoss: 'double défaite',
  },
  rounds: {
    counter: 'Manche {current}/{total}',
    venuesCounter: 'Venues {won}/{total}',
    label: 'Manche {current}',
    roundComplete: 'Manche {round} terminée',
    seriesTally: 'Manches',
    startRound: 'Démarrer la manche {round}',
    startNextRoundFirst: "Cette manche est terminée. Démarrez d'abord la manche suivante.",
    endRound: 'Terminer la manche',
    duelCounter: 'Duel {current} sur {total}',
    extraDuel: 'Duel supplémentaire',
    duelsTally: 'Duels',
    duelComplete: 'Duel {round} : {team}',
    duelDrawn: 'Duel {round} : nul',
    startDuel: 'Démarrer le duel {round}',
    startExtraDuel: 'Démarrer le duel supplémentaire',
    startNextDuelFirst: "Ce duel est terminé. Démarrez d'abord le duel suivant.",
    endDuel: 'Terminer le duel',
    closedOnTablet: 'Terminée sur cette tablette, non confirmée.',
    undoStopsAtRound:
      'Les saisies d’avant cette manche sont closes avec leur manche sur cette tablette. Il ne reste rien à annuler dans cette manche.',
    undoneStaysClosed: 'Annulé : {entry}. La manche {round} reste terminée.',
    undoneUnnamedStaysClosed: 'La dernière saisie est annulée. La manche {round} reste terminée.',
    undoStopsAtDuel:
      'Les saisies d’avant ce duel sont closes avec leur duel sur cette tablette. Il ne reste rien à annuler dans ce duel.',
    undoneDuelStaysClosed: 'Annulé : {entry}. Le duel {round} reste terminé.',
    undoneUnnamedDuelStaysClosed: 'La dernière saisie est annulée. Le duel {round} reste terminé.',
  },
  level: {
    refusedExtraTime: 'Scores à égalité. Jouez {seconds}s de prolongation.',
    refusedSuddenDeath: 'Scores à égalité. Continuez jusqu’à ce qu’un tireur mène.',
    refusedTimeNotFinished: 'Scores à égalité, mais le temps n’est pas écoulé. Continuez l’assaut.',
    playExtraTime: 'Prolongation {seconds}s',
    playSuddenDeath: 'Mort subite',
    undoStopsAtStep:
      'Les saisies d’avant cette prolongation ou cette mort subite sont closes sur cette tablette. Il ne reste rien à annuler après elle.',
    resetRefused: 'Prolongation ou mort subite en cours : le chrono ne peut pas être remis à zéro.',
    suddenDeathBanner: 'MORT SUBITE',
    suddenDeathHint: 'Se termine quand un tireur mène',
  },
  freshness: {
    live: 'En direct',
    polling: 'Mises à jour ralenties',
    stale: 'Plus de mise à jour',
    disabled: 'Direct désactivé',
  },
  liveMatch: {
    red: 'Combattant 1',
    blue: 'Combattant 2',
    noExchanges: 'Aucun échange pour le moment.',
    voidedHidden: '{count} échange{plural} annulé masqué',
    directCard: 'Carton direct',
    matchLost: 'Assaut perdu',
    started: 'Début',
    ended: 'Fin',
    referee: 'Arbitre',
    doubleLoss: 'Double défaite',
    doubleLossSubtitle: 'Les deux combattants perdent - limite de doubles atteinte',
    blackCard: 'Carton noir',
    upNext: 'À suivre',
    versus: 'contre',
    waitingForMatch: 'En attente du prochain assaut...',
    noQueue: "Plus aucun assaut programmé sur cette lice aujourd'hui",
  },
  onPiste: {
    line: 'En piste : {who}',
    emptySeat: 'Combattant {position}',
    removedSeat: 'Poste {position} (retiré)',
  },
  pad: {
    rulesChanged: "L'organisateur a changé les règles de cet assaut.",
    noExchangeReason: "Motif de l'absence d'échange",
    afterblowTitleDeductive: '{attacker} +{attackerPts}, {defender} +0 (déductif)',
    afterblowTitleFull: '{attacker} +{attackerPts}, {defender} +{defenderPts}',
    noExchangeReasons: {
      outOfBounds: 'Sortie de lice',
      simultaneousStop: 'Arrêt simultané',
      noValidHit: 'Pas de touche valide',
      other: 'Autre',
    },
  },
  theme: {
    change: 'Thème de couleur : {current}. Passer à {next}.',
    hybrid: 'Hybride',
    dark: 'Sombre',
    light: 'Clair',
  },
  penalties: {
    group: 'Groupe',
    cards: {
      yellow: 'Jaune',
      red: 'Rouge',
      black: 'Noir',
    },
  },
  forfeits: {
    title: 'Forfait',
    fighter: 'Combattant',
    team: 'Équipe',
    reason: 'Motif',
    canContinue: 'Le combattant peut continuer le tournoi',
    note: 'Note optionnelle',
    record: 'Enregistrer le forfait',
    recording: 'Enregistrement...',
    recordError: "Impossible d'enregistrer le forfait.",
    rulesInvalid:
      'Les règles de forfait de ce tournoi sont illisibles. Demandez à un organisateur de corriger son ruleset de pénalités.',
    rulesUnconfirmed:
      'La tablette n’a pas pu lire les règles de forfait de ce tournoi : répondez selon ces règles.',
    confirmTitle: 'Enregistrer le forfait ?',
    confirmBody: "{fighter} abandonne ce match. Cela met fin à l'assaut.",
    reasons: {
      injury: 'Blessure',
      voluntary: 'Volontaire',
      no_show: 'Absent',
      black_card_1: 'Carton noir',
      black_card_2: 'Deuxième carton noir',
      conduct_violation: 'Violence / comportement',
    },
  },
} as const satisfies DeepString<typeof enScoring>;
