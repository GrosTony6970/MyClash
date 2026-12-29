---
title: Le staff et les arbitres
description: 'Créer les comptes des tablettes de score, ajouter vos arbitres, et les affecter aux poules.'
order: 9
section: steps
---

**Ce que vous allez faire :** donner un compte à chaque tablette de score, ajouter vos arbitres,
et laisser MyClash les affecter.

## Les tablettes de score

Sur votre événement, ouvrez **Staff événement**.

1. L'encadré **Connexion staff** contient le lien de connexion de vos tablettes, avec un QR code
   à scanner depuis la tablette. Le lien ouvre la tablette de score avec votre événement déjà
   rempli.
2. Dans l'onglet **Scoring**, remplissez le nom affiché (par exemple « Tablette lice 1 »),
   l'identifiant et le **PIN**, puis cliquez sur **Créer un compte de scoring**. Le PIN compte de
   6 à 16 chiffres ; MyClash refuse les codes faciles comme 123456 ou 111111.
3. Sous **Affectations de lice**, donnez au compte les lices qu'il marque. Un compte ne marque
   que les lices qui lui sont affectées.

Les autres onglets (**Accueil**, **Contrôle du matériel**, **Photos**) créent des comptes pour
votre accueil, votre contrôle du matériel et la modération des photos.

![Staff événement : le lien de connexion et son QR code, et un compte de scoring](../../../assets/guide/06-staff.png)

Imprimez la [fiche de l'accueil](/guide/welcome-desk-sheet) et la
[fiche du contrôle du matériel](/guide/gear-check-sheet) pour ces bénévoles. Voici ce
qu'affichent leurs tablettes (en anglais ici) :

![La tablette de l'accueil : une personne arrivée, les autres avec leur bouton Arrivé](../../../assets/guide/14-desk.png)

![La tablette du contrôle du matériel : une épée longue conforme, l'arme du combattant suivant pas encore contrôlée](../../../assets/guide/14-gear.png)

Un compte ne se supprime pas, il se désactive. L'identifiant d'un compte désactivé ne peut pas
être réutilisé.

## Les arbitres

Ouvrez **Arbitres**. L'**Espace arbitres** a quatre onglets : **Liste**, **Qualifications**,
**Effectif** et **Affectations**. Suivez-les dans cet ordre.

1. **Liste** : cherchez une personne de votre événement dans **Ajouter un arbitre**, et cliquez
   sur **+ Ajouter**.
2. **Qualifications** : indiquez ce que chaque arbitre sait faire : déclarant, assesseur ou
   table. Il faut pour cela un profil global ; liez-en un d'abord si MyClash le demande.
3. **Effectif** : combien de places d'arbitre a un combat, et qui peut tenir chacune. Cela se règle
   séparément pour les poules, les rondes suisses, le tableau et les finales.
4. **Affectations** : cliquez sur **Lancer le calcul**. MyClash propose un arbitre pour chaque place
   de chaque poule, ronde suisse et combat de tableau pas encore commencé. Vérifiez, puis cliquez sur
   **Appliquer le calcul**. Quand tout vous convient, cliquez sur **Verrouiller les affectations** :
   MyClash annonce alors son poste à chaque arbitre.

Pour remplir une place à la main, cliquez sur **Affecter** à côté d'elle. Quand quelqu'un la tient déjà
pour une partie des combats, MyClash demande **Quels matchs ?** : seulement ceux où la place est vide,
ou toute la poule.

![L'onglet Affectations : les règles vérifiées par MyClash, et toutes les places pourvues](../../../assets/guide/06-referee-assignments.png)

## Les règles que MyClash vérifie

Certaines règles n'ont pas d'interrupteur : personne n'arbitre son propre combat, personne
n'arbitre en même temps qu'il combat, qu'il arbitre ailleurs ou qu'il anime un atelier, et
personne n'arbitre en dehors de ses disponibilités. C'est vous qui les saisissez, dans **Disponible
pour** et **Disponible le**, à côté de chaque arbitre : un arbitre n'a pas d'écran pour cela,
demandez-les-lui. Sans rien de coché, il est disponible tout le temps. Si vous glissez un match d'une
poule sur une autre piste, à l'heure de ses autres matchs, personne ne peut prendre la poule
entière : déplacez ce match, ou affectez les matchs un par un.

Les autres sont des vérifications que vous pouvez désactiver sous **Règles vérifiées** :
**Sa poule** (arbitrer une poule où l'on combat, à un autre moment), **Poule, suisse ou tableau en
cours** (arbitrer pendant que sa propre poule ou ses rondes suisses tournent ailleurs, ou tant qu'on
est encore dans un tableau), **Deux rôles**, **Participation à un atelier**,
**Repos entre arbitrages** et **Capacité**, plus un **Plafond quotidien de combats** (0 = aucune
limite).

## Quand un arbitre doit combattre

Vous pouvez affecter les arbitres d'un tableau avant de savoir qui y combattra. Quand un nom entre
dans un combat et que cette personne l'arbitre, ou arbitre ailleurs à la même heure, MyClash lui
retire l'arbitrage en quelques secondes, même si les affectations sont verrouillées. Le meilleur
arbitre libre prend la place, et les administrateurs de votre organisation reçoivent un message.

- **Personne n'est libre :** la place reste vide, et le message le dit.
- **La poule à arbitrer a déjà commencé :** rien ne change. Le message vous demande de vérifier.
- **Un combat reçoit son horaire plus tard :** MyClash ne remplace personne. Le conflit s'affiche en
  rouge dans l'onglet **Affectations**.

<aside class="guide-warn">
  <p><strong>Difficile à annuler.</strong> <strong>Tout effacer</strong> supprime toutes les
  affectations, sauf celles des combats commencés. Tant que les affectations sont verrouillées, le calcul automatique et
  <strong>Tout effacer</strong> sont désactivés : cliquez d'abord sur
  <strong>Déverrouiller les affectations</strong>.</p>
</aside>
