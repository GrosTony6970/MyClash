---
title: Référence de la tablette
description: 'Chaque commande de la tablette de score, quand elle est disponible, ce qu’elle permet, et ce qui demande le réseau.'
order: 23
section: day
---

**Ce que vous allez apprendre :** chaque commande de la tablette de score, dans quel état du
combat elle marche, et que faire quand quelque chose se passe mal. Pour former un bénévole,
commencez par la [Fiche du marqueur](/guide/scorekeeper-sheet).

## Se connecter

- Le lien **Connexion staff** de votre événement ouvre le formulaire avec l'événement déjà rempli.
  Le lien propre à un compte remplit aussi son **Identifiant** : le bénévole ne saisit que le
  **PIN**.
- Sans le lien, la tablette affiche une liste d'événements où choisir.
- Le formulaire par e-mail, sous celui du PIN, est pour les organisateurs. Son lien ouvre
  l'application des organisateurs, pas les lices de la tablette. Avec le rôle **Teneur de score** ou
  plus, ils y ouvrent un combat et le marquent sur la tablette de score, quelle que soit sa lice. Un
  bénévole se connecte avec le PIN.
- **Vos lices** liste les lices du compte. **S'entraîner hors ligne**, sur cette page, lance un
  exercice de deux minutes sans réseau ; il est refusé tant que la tablette a encore quelque chose
  à envoyer.
- La page d'une lice montre le combat en cours, les cinq prochains combats, puis tous les combats
  de la lice.

## L'écran du combat

En haut : **Retour à la liste des assauts**, le code du combat, le tournoi, la poule ou le tour, la lice,
le contrôle du matériel des combattants, et **Actions du match**. **Précédent / suivant** ouvre les combats
d'avant et d'après sur la lice. Le bouton de thème passe de Hybride à Sombre puis à Clair.

En bas, toujours visibles : la dernière saisie du combat, **Annuler la dernière saisie**, et
**Terminer le match**. Touchez la dernière saisie pour lire tout l'**Historique des échanges**. Sur un grand
écran d'ordinateur, l'historique s'affiche sans rien toucher.

**Appeler** prévient les organisateurs : choisissez **Médecin**, **Arbitre principal** ou
**Litige**, et la ligne de la lice dans leur salle de contrôle indique **À traiter** jusqu'à ce
que l'un d'eux y réponde. L'appel demande le réseau et n'est jamais gardé pour plus tard : s'il
dit « Non envoyé : pas de réseau. Appelez de vive voix ou par téléphone. », faites-le.

![La tablette pendant que le chrono tourne](../../../assets/guide/13-pad-running.png)

## Ce qui marche dans quel état

| Commande                                                            | Pas commencé             | Chrono en cours | En pause                                                           | Terminé                                  |
| ------------------------------------------------------------------- | ------------------------ | --------------- | ------------------------------------------------------------------ | ---------------------------------------- |
| Bouton principal du chrono                                          | **Démarrer**             | **Pause**       | **Reprendre**                                                      | **Rouvrir le match** (demande le réseau) |
| **Terminer le match** (ou **Terminer la manche**)                   | —                        | oui             | oui                                                                | —                                        |
| **Réinitialiser** (le chrono seulement, demande d'abord)            | —                        | —               | oui, jusqu'à la prolongation ou la mort subite (demande le réseau) | —                                        |
| **Touche propre**, **Contre-frappe**, **Double**, **Aucun échange** | éteints                  | _éteints_       | oui                                                                | éteints                                  |
| Pénalités                                                           | éteintes                 | oui             | oui                                                                | éteintes                                 |
| Réclamations                                                        | éteintes                 | oui             | oui                                                                | oui                                      |
| **Annuler la dernière saisie**                                      | dès qu'une saisie existe |                 |                                                                    |                                          |
| **Présenter les combattants**, avant une finale                     | oui (demande le réseau)  | —               | —                                                                  | —                                        |

Les boutons d'échange sont éteints pendant que le chrono tourne : l'arbitre arrête, le marqueur
met en pause, saisit l'échange, et reprend.

_Les touches du clavier :_ la barre d'espace démarre et met en pause le chrono (elle ne rouvre
jamais un combat), D saisit un double, U annule la dernière saisie. Elles ne font rien quand une
fenêtre est ouverte ou qu'on écrit dans un champ.

_Un double appui compte une fois_ : le second appui sur le même bouton est ignoré pendant une demi-seconde.

## Présenter les combattants avant une finale

Sur une finale, et sur les autres combats que votre organisateur a choisis, **Présenter les
combattants** (**Présenter les équipes**) s'affiche au-dessus des scores jusqu'au début du combat. Ce
bouton pilote l'écran de la salle (voir [Les écrans dans la salle](/guide/venue-screens)).

- Touchez-le une fois pour le premier combattant. Ensuite, **Suivant : …** nomme ce qui vient :
  l'autre combattant, le VS, la comparaison. « À l'écran : … » dit ce que la salle voit maintenant.
- **Retour** revient d'une étape. **Arrêter** ramène le tableau de score.
- Deux équipes avec un ordre de passage à l'aveugle : une fois les deux ordres déclarés, **Suivant : ordres
  déclarés** vient après la comparaison. Il ramène le tableau de score avec les deux ordres. Touchez
  ensuite **Démarrer**.
- **Démarrer** met fin à la présentation, à n'importe quelle étape, et les boutons disparaissent.
  Leur place reste vide jusqu'à la fin du combat.
- Après chaque étape, les boutons attendent une demi-seconde : un double appui ne saute personne.
- La présentation demande le réseau et n'est jamais gardée pour plus tard. Quand un appui échoue,
  la tablette dit pourquoi. Si le serveur n'a pas répondu, touchez de nouveau.

## Marquer

- Les boutons **Touche propre** et **Contre-frappe** sont ceux du tournoi : son règlement les donne, et
  l'organisateur peut les changer ([Les boutons de la
  tablette](/guide/add-tournament#les-boutons-de-la-tablette)). Un bouton montre le nom de sa cible au-dessus de
  ses points : _Tête +3_. Avec un règlement fourni par MyClash, il montre les points seuls.
- Le nom est enregistré avec la touche, avec ou sans réseau. L'**Historique des échanges** le montre.
- En poules et en rondes suisses, **Double** compte pour la limite affichée **Doubles** x/max. À la
  limite, le combat se termine comme le disent les réglages du tournoi : double défaite, nul, ou le
  score reste.
- **Aucun échange** demande la raison : **Sortie de lice**, **Arrêt simultané**,
  **Pas de touche valide** ou une autre.
- Sous chaque combattant : le score, et le score face à la limite de points. À la limite, le score
  passe en or. Tant que des échanges attendent d'être envoyés, la tablette dit combien.
- _Avec le réseau, le combat se termine seul quand une touche atteint la limite de points_ : les
  boutons s'éteignent et le résultat s'affiche. Sans réseau, **Terminer le match** devient rouge plein
  à la limite : touchez-le. Terminer avant la limite ou la fin du temps demande d'abord une confirmation.
- Le résultat nomme les deux combattants du combat suivant, pour que vous les appeliez.

## Pénalités et réclamations

- **Pénalité**, sous les touches d'un combattant, ouvre toute la liste à la place des touches, avec une
  recherche. Le chrono reste visible et la barre d'espace le met toujours en pause. **Retour aux touches**
  ferme la liste, et un carton aussi.
- Les pénalités habituelles du tournoi ont leur propre bouton à côté de **Pénalité**.
- La tablette affiche le carton que le combattant recevra vraiment : dans un groupe du règlement
  de pénalités, chaque récidive vaut le carton suivant. Un carton jaune est donné tout de suite ; un
  rouge ou un noir demande d'abord (**Donner le carton**). Avec le règlement FFAMHE intégré, le
  rouge coûte un point et le noir fait perdre le combat.
- Le bouton en forme de main enregistre une réclamation, sans question. Quand un combattant
  dépasse la limite de réclamations du tournoi, la tablette propose la pénalité choisie dans les
  paramètres (**Donner le carton**).

![Une recherche de pénalité sur la tablette](../../../assets/guide/13-pad-penalties.png)

## Actions du match

**Actions du match** ouvre les corrections :

- **Inverser les couleurs** et **Inverser les côtés** ;
- **Corriger le score** : des points ajoutés à un côté, ou retirés, pour l'arbitre principal ;
- **Décider du vainqueur** : l'arbitre principal dit qui gagne, et le score reste ;
- **Ajouter du temps** et **Retirer du temps** ;
- choisir un échange, puis **Corriger en aucun échange** pour l'annuler (avec une
  **Raison de correction**) ;
- le forfait : le combattant, la raison, et s'il peut continuer le tournoi, puis
  **Enregistrer le forfait** (pendant que le combat tourne ou est en pause) ;
- **Carton direct** : un carton hors de la liste des pénalités, avec sa raison ;
- **Réinitialiser le match** : efface le combat ; tapez RESET MATCH pour confirmer.

Tout ce qui est dans **Actions du match** demande le réseau, sauf le carton direct, et **Corriger le score** tant
que le combat est ouvert.

![Actions du match, ouvert](../../../assets/guide/13-pad-corrections.png)

### Corriger le score

L'arbitre principal vient à la table : « créditez 2 points au rouge ». Choisissez le combattant, ou l'équipe,
puis touchez **+** ou **−**. La ligne du dessous montre le score avant et après, par exemple « Anna : 5 → 7 ».
Touchez ensuite **Corriger le score**.

- Pour mettre un score à une valeur, touchez jusqu'à ce que la ligne montre cette valeur.
- Cela ne change que le score du combat. Ce n'est jamais une touche : aucune statistique de touches ne la compte,
  et l'historique dit **Correction du score**.
- Une erreur ? **Annuler la dernière saisie** la retire tant que c'est la dernière. Plus tard, saisissez les points
  opposés.
- _Tant que le combat est ouvert_, elle marche sans réseau, comme une touche. Mais pas avant **Démarrer**, ni
  entre deux manches.
- _Une fois le combat terminé_, elle demande le réseau, et la tablette doit avoir tout envoyé. Sur un combat fini
  au temps, le combattant qui mène maintenant gagne tout de suite. Si les scores sont maintenant à égalité et qu'il
  faut un vainqueur, le combat retourne sur la tablette.
- **Un combat fini à la limite de points** retourne sur la tablette quand la correction fait repasser le vainqueur
  sous la limite.
- **Une manche ou un duel clos garde son vainqueur.** Pour changer le vainqueur du combat, utilisez **Décider du
  vainqueur**.
- Après une limite de doubles qui met les deux scores à zéro, il n'y a rien à corriger.
- MyClash la refuse quand un combat suivant a déjà été disputé à partir de ce résultat. Appelez un organisateur.

### Décider du vainqueur

L'arbitre principal nomme le vainqueur, quel que soit le score. Choisissez le vainqueur, tapez le motif, touchez
le bouton au nom du vainqueur, puis confirmez.

- Le score reste tel quel, et le combat se termine. Dans un tableau, c'est ce vainqueur qui passe.
- Cela décide de tout le combat, pas d'une manche ni d'un duel.
- Les organisateurs sont prévenus, dans leur salle de contrôle et par téléphone ou par email. Ils lisent le motif ;
  le public, non.
- Il faut le réseau. La tablette envoie d'abord ce qu'elle garde encore. Si une saisie de ce combat ne peut pas
  partir, elle vous demande de la régler avant.
- **Rouvrir le match** et **Réinitialiser le match** annulent la décision. La tablette le dit d'abord, et les
  organisateurs sont prévenus de nouveau.

## Manches, prolongation et mort subite

- Dans un combat en plusieurs manches, l'en-tête affiche la manche, **Terminer le match** devient
  **Terminer la manche**, et un écran de pause propose de lancer la manche suivante.
- Quand les scores sont à égalité à la fin du temps, la tablette propose l'étape suivante que
  définit le tournoi : la prolongation ou la **Mort subite** (le combat se termine alors dès qu'un
  combattant mène). La tablette refuse de terminer un combat à égalité qui doit être départagé.
- Chaque fois que le chrono atteint sa limite, la tablette sonne et vibre. Elle n'arrête pas le combat
  d'elle-même : l'arbitre arrête, et vous décidez.
- Reprendre une fois le temps écoulé demande d'abord : fermer, terminer le combat, ou continuer
  quand même.

## Les combats par équipes

Un combat entre deux équipes ajoute quelques questions. Qui combat est gardé sur la tablette comme une
touche : cela marche donc sans réseau. Les trois sortes de combat sont expliquées dans
[Les tournois par équipes](/guide/team-tournaments).

- **Relais et Survivant.** Au début, la tablette demande **Qui commence ?** : choisissez un combattant
  par équipe, puis **Valider**. Pour changer de combattant, mettez en pause, puis touchez **Changer de
  combattant** sous l'équipe.
- **Quand un changement est dû,** la tablette donne trois petites vibrations et un son plus aigu qu'à la
  fin du temps ; le bouton s'allume et dit **Changement dû**. Pour une équipe sans noms, touchez
  **Changement fait**.
- **Une série de duels.** Avant chaque duel, la tablette demande **Qui combat ?**, et montre qui a déjà
  combattu. **Terminer le duel** en ferme un et ouvre le suivant. Vous avez choisi la mauvaise
  personne ? **Mauvais combattant**. Un combattant ne peut pas continuer ? **Duel perdu** : la tablette
  dit d'abord si le combat continue ou se termine.
- **Un ordre à l'aveugle.** Avant le début, touchez **Saisir les ordres**. Le capitaine de l'équipe
  rouge saisit son ordre, puis vous passez la tablette au capitaine de l'équipe bleue, qui ne le voit
  pas. Les deux ordres s'affichent ensuite ensemble. Une erreur ? **Saisir de nouveau**. Pas d'ordre du
  tout ? **Commencer sans ordres**.

![Un combat par équipes sur la tablette : Qui commence ? demande un combattant de chaque équipe](../../../assets/guide/13-pad-who-starts.png)

## Sans wifi

| La barre dit                                         | Ce que ça veut dire                                                                                                               |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **EN LIGNE**                                         | Tout est envoyé.                                                                                                                  |
| **SYNCHRONISATION**                                  | Des saisies sont en cours d'envoi.                                                                                                |
| **HORS LIGNE - échanges en attente locale**          | Pas de réseau : continuez, la tablette garde tout.                                                                                |
| **ERREUR DE SYNCHRO**                                | L'envoi a échoué : **Réessayer**.                                                                                                 |
| **MAINTENANCE - échanges gardés sur cette tablette** | MyClash est fermé un moment. Continuez : la tablette garde tout et l'envoie plus tard.                                            |
| Un message rouge sur le compte                       | Le compte est désactivé, ou son rôle ne peut pas marquer. Rien n'est perdu : prévenez un organisateur.                            |
| Touches non enregistrées, **Examiner**               | Le serveur a refusé une saisie : ouvrez **Examiner** pour la renvoyer ou l'abandonner. En attendant, le reste du combat patiente. |

- _En attente sans réseau :_ les touches, les cartons, les réclamations, les corrections du score d'un combat
  ouvert, le chrono (démarrer, pause, reprendre, terminer), les manches et la prolongation.
- _Demande le réseau :_ **Rouvrir le match**, **Réinitialiser** le chrono, déverrouiller un
  combat, les forfaits, décider du vainqueur, la présentation d'une finale, et le reste des **Actions du match**
  sauf le carton direct.
- Un combat terminé hors ligne indique qu'il a été terminé sur la tablette et que le serveur ne
  l'a pas encore confirmé. Il ne peut pas être rouvert avant le retour du réseau.

![La tablette sans réseau](../../../assets/guide/13-pad-offline.png)

### Comment la tablette garde vos saisies

- Chaque appui est d'abord enregistré sur la tablette, puis envoyé. Si la tablette ne peut pas
  l'enregistrer, elle dit « Non enregistré sur cette tablette. Appuyez de nouveau. »
- Les saisies restent dans le stockage du navigateur : recharger la page ou se déconnecter les
  garde. Après une reconnexion, elles partent dès qu'un combat est ouvert, et la page de
  connexion dit combien attendent.
- Elles appartiennent à ce navigateur. Une fenêtre privée ou un autre navigateur sur la même
  tablette a sa propre file, et effacer les données du navigateur supprime les saisies pas encore
  envoyées.
- La tablette demande au navigateur de garder ce stockage, pour qu'une tablette à court de place
  ne l'efface pas d'elle-même.

### Ouvrir la tablette sans réseau

- Une fois la tablette ouverte avec le réseau, elle garde l'application : ses pages s'ouvrent sans
  réseau, page d'un combat comprise. Une page que la tablette n'a pas gardée ouvre la page
  d'accueil à la place, ou, si même celle-ci manque, une page qui dit « Vous êtes hors ligne »
  avec **Réessayer**.
- La tablette garde aussi une copie de sa lice : les combats, leurs scores et chronos, et les
  règles du tournoi. Elle rafraîchit cette copie toutes les 5 minutes tant qu'un écran de la lice
  est ouvert.
- Sans réseau, un combat s'ouvre depuis cette copie et le dit : « Pas de connexion. Voici l'assaut
  tel que cette tablette l'a lu… ». Le score indique **non confirmé**.
- Un combat marqué sur une autre tablette n'est pas dans la copie : « Cet assaut n'est pas encore
  chargé. Il s'ouvrira au retour du réseau. »
- Avant l'événement, ouvrez la liste de la lice sur chaque tablette avec le réseau, puis faites
  une fois **S'entraîner hors ligne**.

### Comment les saisies partent

- Dans l'ordre des appuis. La tablette envoie après chaque appui, à l'ouverture d'un combat ou de
  la liste de la lice, au retour du réseau, et toutes les 5 secondes tant que la barre dit
  **HORS LIGNE** et que le wifi est encore là.
- Une saisie envoyée deux fois ne compte qu'une fois : chacune porte sa propre identité.
- Sur **ERREUR DE SYNCHRO**, la tablette réessaie seule : après 5 secondes, puis 10, 20, 40, puis
  une fois par minute. **Réessayer** envoie tout de suite.
- Une saisie que le serveur refuse passe dans **Examiner**. Elle y est gardée, jamais supprimée :
  **Réessayer** une fois la cause réglée, ou abandonnez-la si vous l'avez déjà ressaisie à la main.
  Les saisies de ce combat attendent derrière elle ; les autres combats continuent.
- Quand la session prend fin, la barre dit **SESSION TERMINÉE** : reconnectez-vous, et la file
  part.

### Le score sur la tablette et le score qui compte

- Sans réseau, la tablette affiche le dernier score du serveur plus les saisies qu'elle garde,
  calculés avec le règlement du tournoi. Le score indique alors « dont … non envoyés ».
- Une fois les saisies envoyées, la tablette relit le combat et le score du serveur remplace le
  sien. C'est le score du serveur qui compte.

### Comment la tablette reçoit les nouvelles

La tablette ne reçoit pas de mises à jour en direct ; elle relit :

- la liste de la lice toutes les 20 secondes, et au retour du réseau ;
- le combat après chaque envoi, et au retour du réseau.

Un changement fait ailleurs (une autre tablette, un organisateur, un planning déplacé) apparaît
donc à la lecture suivante. Quand l'organisateur change les règles d'un combat, la tablette dit
« L'organisateur a changé les règles de cet assaut. » Une nouvelle version de la tablette
s'installe seule à la prochaine page ouverte avec le réseau, sans rien demander.

### Le chrono sans réseau

- Le chrono continue de tourner sur la tablette, et démarrer, pause, reprendre et terminer sont
  mis en file comme les touches.
- Une tablette dont la date ou l'heure est fausse chronomètre quand même juste : le serveur
  utilise depuis combien de temps chaque appui a été fait, pas l'horloge de la tablette. Un appui
  vieux de plus d'un jour est refusé.

### Ce que voient les autres écrans

- La page publique d'un combat, les écrans en direct et ceux de la salle ne montrent que ce qui a
  atteint le serveur. Les saisies encore sur une tablette apparaissent dès qu'elles partent.
- La salle de contrôle de l'organisateur montre la file de chaque tablette et combien de ses
  saisies le serveur a refusées (elles attendent dans **Examiner**), avec **Sync en retard** quand
  une saisie attend plus d'une minute, **Sync bloquée** au-delà de cinq minutes.
- Une tablette donne des nouvelles toutes les 20 secondes tant qu'elle a le réseau. Avec un combat
  sur sa lice et aucune nouvelle depuis une minute, sa ligne passe à l'orange et dit « Pas de
  nouvelles depuis 2 min » ; après cinq minutes elle passe au rouge. Sa ligne « Vu il y a… » dit
  quand elle a donné des nouvelles pour la dernière fois.
- Gardez une tablette par lice : un appui sur le chrono qui croise celui de l'autre tablette passe
  dans **Examiner**. Rien n'empêche une seconde tablette, mais les deux sont prévenues : chaque
  tablette affiche « Une autre tablette marque cette lice. », et la ligne de la lice dans la salle
  de contrôle affiche « ⚠ 2 ». Une tablette compte tant qu'elle a donné des nouvelles depuis la
  lice dans la dernière minute.

## Verrous et qui peut revenir en arrière

- Une poule ou un tableau terminé se verrouille seul 15 minutes après son dernier combat (réglage
  **Verrouillage auto** du tournoi). Un combat verrouillé affiche un bandeau et refuse le score et
  les corrections.
- Un organisateur (**Éditeur** ou plus) peut toujours rouvrir un combat verrouillé. Un compte de
  tablette ne le peut que si le verrouillage auto du tournoi est désactivé.
- Un compte de tablette ne marque que les lices qui lui sont affectées.

![L'écran de résultat après Terminer le match](../../../assets/guide/13-pad-ended.png)
