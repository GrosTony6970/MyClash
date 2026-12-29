---
title: Faire les poules
description: "Générer les poules d'un tournoi, les ajuster, et les montrer aux combattants."
order: 7
section: steps
---

**Ce que vous allez faire :** répartir les combattants d'un tournoi en poules, les ajuster à la
main, et les rendre publiques.

## Générer les poules

1. Sur votre événement, ouvrez **Poules**. La page s'appelle **Gestion des poules**. Choisissez
   votre tournoi parmi les pastilles de couleur en haut.
2. Choisissez comment dimensionner les poules :
   - **Auto · taille cible par poule** : vous réglez **Combattants par poule** (8 au départ), et
     MyClash en déduit le nombre de poules.
   - **Manuel · choisir le nombre de poules** : vous réglez vous-même le **Nombre de poules**.
3. Sous **Contraintes**, laissez **Séparation par club** activée pour séparer les combattants
   d'un même club, et **Équilibrage du niveau** pour que les poules se valent.
   [Les têtes de série et les tirages](/guide/seeding) explique comment se fait le tirage.
4. Cliquez sur **Générer les poules**.

![Deux poules de six combattants, avec les réglages des poules à droite](../../../assets/guide/04-pools.png)

La page ouvre ensuite l'onglet **Matchs** : tous les combats de toutes les poules.
**Classements** montre le classement de chaque poule au fil des combats. Si le tournoi
[compare des poules de tailles différentes](/guide/formats), le premier nombre est par combat.

## Ajuster à la main

- Faites glisser un combattant sur une autre poule pour le déplacer, ou sur la liste des non
  affectés pour le retirer. Sans glisser, utilisez la liste à côté de son nom : elle le déplace vers
  la poule choisie.
- **+ Ajouter une poule vide** ajoute une poule que vous remplissez à la main.
- **Régénérer** refait le tirage après un ajout ou un départ. Avec les mêmes personnes et les mêmes
  réglages, il donne les mêmes poules.

Quand les poules vous conviennent, **Planifier ces poules** et **Affecter les arbitres** mènent aux deux
étapes suivantes.

## Deux ou trois tours de poules

Vous avez 40 combattants. Ils font des poules le samedi matin ; les 24 meilleurs refont des poules
l'après-midi ; le tableau a lieu le dimanche. Chacune de ces étapes est un **tour de poules**.

1. Dans les réglages du tournoi, ouvrez l'onglet **Format**. Sous **Tours de poules**, choisissez
   2 ou 3. Pour chaque tour sauf le dernier, indiquez les **Combattants qui passent** (vide : tout
   le monde) et comment ils sont **Choisis** : **Rang général** (les meilleurs de toutes les
   poules ensemble) ou **Par place en poule** (tous les premiers, puis tous les deuxièmes, etc.).
   Choisissez le **Classement** : le dernier tour seulement, ou tous les tours (la moyenne des
   tours d'un combattant). Cliquez sur **Enregistrer**.
2. Générez le tour 1 comme ci-dessus. La page des poules affiche alors **Tour 1** et **Tour 2**
   au-dessus de ses onglets.
3. Ouvrez **Tour 2**. Indiquez un **Nombre de poules** (ou une taille de poule) et cliquez sur
   **Préparer le tour 2**. Ses poules et ses combats existent, sans personne dedans (« À
   définir »). Placez-les au planning et donnez-leur des arbitres, comme toute poule. Vous pouvez
   le faire dès le vendredi.
4. Quand le tour 1 est fini, choisissez comment se font les **Nouvelles poules** (**Équilibrées**,
   **Par niveau** ou **Au hasard**), laissez cochées les deux cases qui séparent les combattants qui se sont déjà
   affrontés et les clubs, et cliquez sur **Tirer le tour 2**. Les noms entrent dans les combats
   préparés : pistes, horaires et arbitres restent. Chaque combattant qui a un compte reçoit sa
   poule, sa piste et son horaire, ou sa place.

![Le tour 2 préparé, en attente de son tirage](../../../assets/guide/04b-pool-rounds.png)

- **Une égalité à la dernière place qualifiée :** la page nomme les combattants à égalité, et
  **Tirer le tour 2** attend que vous choisissiez qui passe. L'ordre alphabétique ne décide jamais.
- **Un résultat du tour 1 corrigé après le tirage :** personne ne bouge. La page indique que le
  tour 2 ne correspond plus aux résultats ; tirez-le à nouveau pour les suivre.
- **Un combattant part avant son premier combat du tour :** **Remplacer** sur sa place la donne au
  combattant suivant du classement, avec ses combats, ses pistes et ses horaires.
- Les poules continuent leur numérotation : après les poules 1 à 4, le tour 2 commence à la
  poule 5. Le tableau se remplit à partir du dernier tour, une fois celui-ci fini.
- **Au hasard** ignore le classement : il mélange ceux qui passent. **Tirer le tour 2** à nouveau
  garde le même mélange, donc un résultat corrigé ne déplace que les combattants qu'il déplace.
- **Un tournoi par équipes** fait ses tours de poules de la même façon, avec des équipes au lieu
  de combattants : pas de case pour les clubs, et chaque membre d'une équipe qui a un compte reçoit
  la poule, la piste et l'horaire de l'équipe, ou sa place. Les niveaux marchent aussi pour les
  équipes : une équipe qui quitte le tour 2 avant son premier combat est remplacée par l'équipe
  suivante du classement, ou, dans une poule de niveau supérieur, par la meilleure équipe du niveau
  inférieur, dont la place revient à l'équipe suivante restée sur le banc. Sortez d'abord l'équipe
  sur la page **Équipes**, puis cliquez sur **Remplacer** sur sa place.

### Niveaux : une seconde chance dans des poules de niveau inférieur

Les combattants qui ne passent pas peuvent continuer à tirer, dans des poules à eux. Dans l'onglet
**Format**, sous la coupe d'un tour, cochez **Niveaux : ceux qui ne passent pas tirent dans des
poules de niveau inférieur**. **Niveau supérieur : combattants** indique combien passent dans les
poules de niveau supérieur ; **Niveau inférieur : combattants** combien tirent dans les poules de
niveau inférieur (vide : tous les autres encore en lice). Choisissez ensuite à quoi servent les
poules de niveau inférieur :

- **Places seulement :** le tour suivant, ou le tableau, prend le niveau supérieur seul. Le tableau
  se remplit dès que les poules de niveau supérieur sont terminées, pendant que celles de niveau
  inférieur continuent.
- **Places pour le niveau inférieur :** un **Nombre de places** du tour suivant, ou les dernières
  têtes de série du tableau, vont aux meilleurs des poules de niveau inférieur. Si un combattant
  se retire avant son premier combat du tableau, sa place va au suivant de son propre niveau.
- **Un classement commun :** le tour suivant, ou le tableau, lit les deux niveaux comme un seul
  classement.

Sur la page des poules, **Préparer le tour 2** demande alors les poules de niveau supérieur
(**Nombre de poules**) et celles de niveau inférieur (**Poules de niveau inférieur : nombre de
poules**), et les range sous **Niveau supérieur** et **Niveau inférieur**. Chaque niveau est tiré à
part. Une égalité attend votre choix ligne par ligne : d'abord **Pour les poules de niveau
supérieur**, puis **Pour les poules de niveau inférieur**. Chaque écran indique « Niveau supérieur »
ou « Niveau inférieur » à côté du nom d'une poule, et hors du tableau le niveau supérieur est
classé au-dessus du niveau inférieur.

Si un combattant quitte le niveau supérieur avant son premier combat, **Remplacer** fait monter le
meilleur des poules de niveau inférieur, tant qu'aucun de ses combats de niveau inférieur n'a
commencé, et donne sa place de niveau inférieur au meilleur des combattants rentrés chez eux.

![Le tour 2 préparé avec deux niveaux](../../../assets/guide/04c-pool-levels.png)

## Montrer les poules aux combattants

Il n'y a pas d'interrupteur à part pour les poules. Les combattants les voient dès que le
**tournoi** est public (et l'événement aussi). **Notifier les participants** ouvre un message aux
combattants, déjà rempli avec « les poules sont prêtes ».

<aside class="guide-warn">
  <p><strong>Difficile à annuler.</strong> <strong>Régénérer</strong> et
  <strong>Supprimer toutes les poules</strong> suppriment les poules et tous leurs combats. Dès
  qu'un combat a été marqué, une poule ne se modifie plus : déplacer un combattant, la renommer ou
  la supprimer est refusé. Seul le propriétaire de l'organisation peut alors effacer des combats
  marqués. Vérifiez les poules avant le premier combat.</p>
</aside>
