---
title: Le tableau final
description: "Générer le tableau d'élimination et le remplir à partir du classement des poules."
order: 11
section: steps
---

**Ce que vous allez faire :** créer le tableau d'élimination et le remplir avec les meilleurs
combattants des poules.

## Générer le tableau

1. Sur votre événement, ouvrez **Tableau**. La page s'appelle **Gestion du tableau**.
2. Vérifiez les réglages, ou laissez-les tels quels :
   - **Format** indique élimination directe ou double élimination. Il se lit ici ; il se change dans
     les réglages du tournoi, onglet **Format**.
   - **Nombre de qualifiés (top N des poules)** : combien de combattants continuent. Vide, MyClash
     décide.
   - **Taille du tableau forcée** : un tableau plus grand que le nombre de combattants exempte les
     meilleurs du premier tour.
   - **Stratégie de tirage** : qui rencontre qui au premier tour. Gardez le choix proposé :
     **Standard** après des poules, **Par classement du système suisse** après des rondes suisses. Voir
     [Les têtes de série et les tirages](/guide/seeding).
3. Cliquez sur **Générer le tableau**. Vous pouvez le faire avant la fin des poules : les noms
   viennent ensuite.

![La configuration du tableau, avant sa création : nombre de qualifiés, taille et stratégie de tirage](../../../assets/guide/08a-bracket-choices.png)

Pendant les poules, la page dit combien de combats de poule restent avant de pouvoir le remplir.

## Le remplir à partir des poules

Quand les poules sont finies, cliquez sur **Remplir le tableau**. Choisissez **Rang général** (les
meilleurs de toutes les poules) ou **Par place en poule** (poule par poule : le premier de chaque
poule, puis le deuxième de chaque poule, et ainsi de suite). MyClash place les combattants au
premier tour selon le classement des poules.

**À égalité pour la dernière place ?** Deux combattants peuvent être à égalité sur tous les
départages, avec une seule place à prendre. MyClash ne choisit jamais à votre place : le remplissage
s'arrête et les nomme. Cochez qui entre (faites-les d'abord combattre, si vous voulez), puis cliquez
sur **Enregistrer et remplir le tableau**.

**Par place en poule** sépare au premier tour deux combattants d'une même poule, et met les deux
meilleurs d'une poule dans des moitiés opposées du tableau, chaque fois que c'est possible. Si un
combattant se retire, le suivant de sa poule monte : chaque poule garde sa part des places. Cela se
fait au remplissage de la fin des poules, à **Remplir le tableau** et à **Re-tirer le 1er tour**.
Le remplissage automatique après un résultat de poule modifié garde un combattant retiré qui a
déjà sa place. Un premier de poule est toujours tête de série devant tous les deuxièmes. Avec des
poules très inégales, un combat du premier tour peut donc encore opposer deux combattants de la
même poule.

Un combattant qui n'est dans aucune poule n'est placé par aucun de ces deux choix. **Re-tirer le
1er tour** avec **Par classement HEMA** ou **Tirage aléatoire** ignore les poules et classe tous
les combattants encore en lice. Quand personne ne reste pour une place, la page du tableau indique
combien de places du 1er tour sont vides. Leurs combats attendent que vous y placiez quelqu'un à
la main.

Chaque combattant qui a une place dans le tableau, à n'importe quel tour, y compris celui que vous
avez placé à la main, porte la mention **Dans le tableau** dans l'onglet **Classements** des poules
et dans les classements publics.

![Gestion du tableau : la configuration et le podium qui attend ses combattants](../../../assets/guide/08-bracket.png)

Les combats du tableau se marquent ensuite sur la tablette, comme ceux des poules. Chaque
vainqueur passe seul au tour suivant.

## Modifier un combat

Cliquez sur la carte d'un combat. La fenêtre **Modifier cette place** permet de mettre un autre
combattant de chaque côté, de choisir la lice et de nommer les arbitres. **Ouvrir la page du combat**
mène à ses touches et à ses corrections. **Marquer**, sur la carte, ouvre la tablette de score. Dès que
le combat a commencé, ses deux combattants ne peuvent plus changer.

![La fenêtre d'un combat : un combattant de chaque côté, la lice et le forfait](../../../assets/guide/08b-bracket-bout.png)

## Quand un résultat de poule change

Si un résultat de poule change après le remplissage du tableau, un bandeau le signale et propose
la correction. **Re-tirer le 1er tour** remplit à nouveau le premier tour, comme **Remplir le
tableau**, avec la stratégie que vous choisissez et le dernier choix de remplissage. Il est refusé
tant qu'une poule n'est pas finie, et dès qu'un combat du premier tour a commencé.

<aside class="guide-warn">
  <p><strong>Difficile à annuler.</strong> <strong>Régénérer le tableau</strong> et
  <strong>Supprimer le tableau</strong> suppriment tous les combats du tableau, avec leurs
  échanges, cartons et affectations d'arbitres. Dès qu'un combat a eu lieu, seul le propriétaire
  de l'organisation peut encore le faire.</p>
</aside>
