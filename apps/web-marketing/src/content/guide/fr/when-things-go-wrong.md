---
title: Quand quelque chose se passe mal
description: 'Que faire le jour J quand un score est faux, un combattant abandonne, un arbitre manque, une tablette est perdue ou la journée prend du retard.'
order: 27
section: day
---

**Ce que vous allez apprendre :** comment régler les problèmes d'une journée de compétition, qui
peut régler chacun, et ce que MyClash refuse. Les rôles sont expliqués dans
[Les accès](/guide/staff-access).

## Où sont les corrections

La plupart des corrections se font sur la page du combat. Pour l'ouvrir, allez dans **Poules**,
onglet **Matchs**, et cliquez sur la ligne du combat (**Marquer**, sur la même ligne, ouvre la
tablette de score). Ou ouvrez **En direct**,
dépliez la ligne d'une lice, et cliquez sur **Détail**.

## L'arbitre principal change un score ou un résultat

Les deux se font sur la tablette de la lice, dans **Actions du match**. Pas besoin d'un organisateur.

- **« Créditez 2 points au rouge. »** **Corriger le score** ajoute des points à un côté, ou en retire. Cela marche
  pendant le combat, et après, jusqu'à son verrouillage.
- **« Le rouge gagne. »** **Décider du vainqueur** termine le combat pour le combattant que nomme l'arbitre
  principal. Le score ne change pas. **En direct** montre alors la décision sous la lice, avec son motif, jusqu'à
  ce que quelqu'un clique sur **Vu**. Les administrateurs et le propriétaire reçoivent aussi un message.
- **La décision était une erreur.** La table touche **Rouvrir le match**, et vous êtes prévenu de nouveau. Vous
  pouvez aussi cliquer sur **Annuler cet enregistrement** sur la page du combat (_Éditeur_ ou plus).

[Référence de la tablette](/guide/pad-reference#corriger-le-score) dit quand chacune est ouverte.

## Un score est faux après la fin du combat

- **Un échange est faux.** Sur la page du combat, cliquez sur **Invalider** à côté et donnez un
  motif (il est obligatoire). **Restaurer** le remet. MyClash recalcule le score à partir des
  échanges. Si le nouveau score ne termine plus le combat (il s'est fini au temps, ou il est
  maintenant sous la limite de points), le combat retourne sur la tablette et le marqueur le
  termine à nouveau. _Teneur de score_ ou plus ;
  _Éditeur_ ou plus une fois le combat verrouillé.
- **Le combat doit reprendre.** Cliquez sur **↻ Rouvrir le match**, puis **Annuler le
  résultat**. Dans un tableau, les combats qui attendaient ce résultat sont vidés. Si un combat
  suivant a déjà été disputé, seul un _Éditeur_ ou plus peut continuer, en cochant **Oui,
  supprimer ces assauts et les remettre au programme** : ces combats devront être refaits.
- **Le résultat était faux** (les arbitres ont tranché autrement, une erreur de saisie, une panne
  de tablette). Enregistrez une correction, sous **Correction — le résultat enregistré était
  faux** : choisissez **Décision de l’arbitre**, **Correction de saisie** ou **Défaillance
  technique**, et saisissez les deux scores. _Éditeur_ ou plus. Elle compte dans les classements
  et dans l'export HEMA Ratings.

![La page d'un combat terminé : les deux touches avec leurs points, le score 2–1, Rouvrir le match, et le panneau de correction (en anglais ici)](../../../assets/guide/16-match-page.png)

MyClash refuse une correction qui changerait un combat déjà disputé à partir de ce résultat, ou
qui finirait un combat à égalité là où l'égalité n'est pas permise. Rien n'est changé alors.

Par défaut, un combat se verrouille 15 minutes après la fin de sa poule ou de son tableau.
**Déverrouiller le match** (_Éditeur_ ou plus) le rouvre.

<aside class="guide-warn">
  <p><strong>Difficile à défaire.</strong> Une fois l'événement terminé, ses résultats sont figés.
  Rouvrir, les forfaits et les corrections sont refusés. Une invalidation devient une demande
  (<strong>Demande de correction soumise pour validation.</strong>) que l'équipe MyClash valide,
  pas votre organisation. L'événement se
  termine tout seul le surlendemain matin de son dernier jour : vérifiez les résultats avant. Pour le
  terminer plus tôt, cliquez sur <strong>Clôturer l'événement</strong> sur sa page : elle dit d'abord
  combien de combats n'ont pas de résultat.</p>
</aside>

## Un combattant abandonne ou se blesse

- **Pendant ou avant un combat :** sur la page du combat (ou sur **Tableau**), **Enregistrer un
  forfait**, puis la raison sous **Forfait — un combattant a cessé de combattre** : **Blessure**,
  **Volontaire**, **Absent**, **Carton noir (simple)**, **Carton noir (double)** ou **Faute de
  comportement**. _Teneur de score_ ou plus. La tablette de la lice le peut aussi, pendant que le
  combat est en cours ou en pause.
- **En poule ou en ronde suisse,** une blessure ou un forfait volontaire affiche **Peut
  continuer**, coché : le combattant reste pour ses combats suivants. Décochez-le s'il s'en va :
  ses combats de poule restants sont alors déclarés forfaits aussi. Les combats déjà disputés
  restent et comptent.
- **Dans un tableau,** l'adversaire passe.
- **Le score d'un forfait** vient de votre règlement de pénalités. Avec les règles FFAMHE, une
  blessure garde le score du moment ; un forfait volontaire ou pour comportement est une défaite
  0–6, et le comportement disqualifie aussi. Le deuxième forfait d'un combattant dans le tournoi le disqualifie.
- **Un combat terminé** ne prend pas de forfait : enregistrez plutôt une correction.
- **Pour retirer un combattant d'un tournoi,** ouvrez **Participants**, l'onglet du tournoi, et
  cliquez sur **Retirer** à côté de lui : « Ses combats de poule restants seront déclarés
  forfaits. » Le premier combattant de la liste d'attente prend la place. **Annuler le retrait**
  le remet, sauf si le tournoi est complet entre-temps. _Éditeur_ ou plus.
- **Un forfait enregistré par erreur :** **Annuler cet enregistrement** (_Éditeur_ ou plus) rend
  au combat son résultat d'avant et remet les combats de poule du combattant. C'est refusé dès
  qu'un combat suivant a commencé.

## Un combattant ne se présente pas

Dépliez la ligne de la lice dans **En direct** et cliquez sur **Combattant absent**. Dites qui, puis
choisissez : faire ce combat plus tard (il change de place avec le suivant sur la lice), le perdre par
forfait (raison **Absent**), ou sortir le combattant du tournoi. Regardez d'abord l'accueil : son
onglet **Pas arrivés** liste ceux qui n'ont pas été pointés. Certaines règles de forfait disqualifient aussi un combattant qui déclare forfait avant
son premier combat.

## Un arbitre manque

- Le plus rapide : dépliez la ligne de la lice dans **En direct** et cliquez sur **Changer un
  arbitre**. La liste dit qui est libre. Si les arbitres sont verrouillés, votre changement passe à
  travers le verrou, qui reste en place. MyClash prévient le nouvel arbitre. Prévenez vous-même celui
  qui part.
- Ou changez l'arbitre d'une poule sur **Arbitres**, ou d'un combat dans **Poules**, onglet
  **Matchs**. _Éditeur_ ou plus.
- Les règles d'arbitrage s'appliquent toujours. MyClash refuse un arbitre qui arbitrerait son
  propre combat, qui combat ou enseigne à ce moment-là, ou qui est hors de ses disponibilités. Un choix déconseillé demande confirmation.
- Sur ces deux pages, si les affectations sont verrouillées (« Les affectations d’arbitres sont verrouillées.
  Déverrouillez-les d’abord sur la page Arbitres. »), cliquez sur **Déverrouiller les
  affectations**, faites le changement, puis **Verrouiller les affectations** : le verrouillage
  prévient les arbitres.

## Une tablette est perdue, ou un PIN oublié

- Sur **Staff événement**, **Réinitialiser PIN** donne un nouveau PIN au compte. **Lien de
  connexion pour** le compte remplit l'événement et l'identifiant : il ne reste que le PIN à
  saisir. _Éditeur_ ou plus.
- Pour changer de tablette, connectez la nouvelle avec le même identifiant et le même PIN. Un
  compte peut être connecté sur plusieurs tablettes.
- Pour une tablette perdue, réinitialisez le PIN : toutes les tablettes du compte sont déconnectées
  tout de suite. Le compte garde ses lices. Une tablette retrouvée garde les touches qu'elle n'avait
  pas envoyées, et demande le nouveau PIN avant de les envoyer.
- Dans **En direct**, **Affecter un marqueur** confie une lice à un autre marqueur. _Teneur de
  score_ ou plus.

## Des touches ont été refusées après un passage hors ligne

La tablette les liste sous **Touches refusées par le serveur**, avec **Réessayer**,
**Supprimer** et **Tout supprimer pour cet assaut**. Elles sont gardées là, pas perdues :
réessayez une fois la cause levée, ou supprimez une touche que vous avez déjà ressaisie à la main.

Vous ne pouvez pas ajouter un échange depuis votre espace : ressaisissez-le sur la tablette, ou
enregistrez une correction. Après l'événement, **Débriefing** les liste sous **Échanges refusés
par le serveur**.

## La journée prend du retard

Dans **En direct**, dépliez la ligne de la lice en retard et cliquez sur **Décaler la suite dans le
planning**. Sur **Planning** :

- Une lice en retard affiche **▲ 12 min de retard** au-dessus de sa colonne, avec un bouton
  **+12** qui décale les prochains combats de cette lice du retard. Les barres du programme ne
  bougent pas.
- Le jour même, **⏱ En retard — 12 min** ouvre une fenêtre pour décaler la suite de la journée :
  toutes les barres et tous les combats pas encore commencés bougent ensemble. « Les combats déjà
  disputés, ou en cours sur une lice, ne bougent pas. » Confirmez avec **Décaler la journée**.
  C'est refusé si quelque chose passait minuit. _Éditeur_ ou plus.
- Après l'un ou l'autre, **Prévenir les combattants et les arbitres** ouvre un message déjà rédigé.
  Vous le lisez et vous l'envoyez.

## Les mauvais combattants, ou la mauvaise lice

- **Dans un tableau,** cliquez sur la carte du combat : **Modifier cette place** met un autre
  combattant de chaque côté, tant que le combat n'a pas commencé. _Administrateur_ ou plus.
- **En poule,** les combattants d'un combat ne se changent pas un par un. Déplacez le combattant vers une autre
  poule sur **Poules**, tant qu'aucun combat de l'une ou l'autre poule n'a été disputé. _Administrateur_ ou
  plus.
- Les poules et les tableaux peuvent être générés à nouveau (_Administrateur_ ou plus). Une fois des combats marqués, seul le
  _Propriétaire_ le peut, en tapant le nombre de combats marqués.
- Pour déplacer un combat sur une autre lice, utilisez la liste des lices sur sa ligne dans
  **Poules**, onglet **Matchs**. _Éditeur_ ou plus. Une tablette à PIN ne voit que les combats de
  ses propres lices.
