---
title: Les formats
description: "Tous les formats qu'un tournoi peut avoir : poules, tours de poules, rondes suisses, élimination simple et double. Ce que fait chacun, et comment choisir."
order: 14
section: concepts
---

**Ce que vous allez apprendre :** tous les formats qu'un tournoi peut avoir, ce qui se passe dans chacun, comment les
assembler, et lequel choisir.

## L'idée

Un tournoi est une chaîne. Chaque maillon est un format, et les meilleurs passent d'un maillon au suivant. La chaîne
habituelle :

> **Poules** → **Élimination simple** → **Classement final**

Vous choisissez la chaîne à la création du tournoi, à l'étape **Format**, en cliquant sur une carte :

| Carte                                             | La chaîne                                | Bien pour                                                                            |
| ------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------ |
| **Poules, puis élimination simple**               | Poules → tableau                         | Presque tous les tournois                                                            |
| **Poules, puis élimination double**               | Poules → tableau avec une seconde chance | Peu de combattants, et une longue journée                                            |
| **Poules seules**                                 | Poules → classement                      | Une soirée de club, une rencontre de débutants                                       |
| **Système suisse, puis élimination simple**       | Rondes suisses → tableau                 | Beaucoup de combattants qui doivent tous combattre autant                            |
| **Tableau seul**                                  | Tableau                                  | Très peu de temps                                                                    |
| **Deux tours de poules, puis élimination simple** | Poules → nouvelles poules → tableau      | Beaucoup de monde, sur deux jours                                                    |
| **Personnalisé**                                  | La vôtre                                 | Trois tours de poules, les rondes suisses seules, des poules puis des rondes suisses |

Avec **Personnalisé**, vous choisissez un début (poules, système suisse, poules puis système suisse, ou aucun) et un
tableau (aucun, simple ou double). Seul un tournoi sans l'un ni l'autre est refusé.

Le tournoi se termine tout seul quand son dernier maillon est fini : le tableau a un vainqueur, les rondes suisses sont
terminées, ou le dernier combat de poule a eu lieu.

## Les poules

Chaque combattant d'une poule rencontre une fois chacun des autres. Une poule de 6, c'est 15 combats, et 5 pour chaque
combattant. Une poule de 8, c'est 28 combats.

- **La taille** : de 3 à 12 combattants. MyClash propose 8. Avec 5 ou 6, la journée est bien plus courte.
- **Qui passe** : vous décidez combien, plus tard, en faisant le tableau.
- **Le classement** suit le règlement. Avec TF_v1 : d'abord le score de poule, puis les victoires, puis le moins de
  doubles, puis le moins de touches reçues. Avec Wins only : les victoires, puis la différence de points, puis les
  points marqués. [Les règlements](/guide/rulesets) explique comment les autres classent.

![Deux poules de six combattants](../../../assets/guide/04-pools.png)

Une poule reste sur une seule lice. C'est donc le nombre de poules, et pas seulement le nombre de lices, qui décide de la
durée des poules.

**Des poules de tailles différentes.** Dans une poule de 6, un combattant a 5 combats ; dans une poule de 5, seulement 4.
Anna gagne ses 5 combats et Ben gagne ses 4. À 3 points la victoire, Anna a 15 et Ben 12 : Anna est devant parce que sa
poule était plus grande. Activez **Comparer des poules de tailles différentes**, dans **Règles des matchs**, et le premier
nombre est divisé par les combats que chacun a terminés. Les deux affichent alors 3, et la règle suivante du classement
décide.

- C'est désactivé au départ, et seulement pour les poules : les rondes suisses et le tableau ne s'en servent pas.
- Avec le règlement « Wins only », le classement gagne une colonne, **Victoires par combat**.
- TF_v1 ne l'a pas. Son score est déjà divisé par les touches reçues : une poule plus grande ne donne aucun avantage.

## Deux ou trois tours de poules

Les meilleurs des premières poules combattent encore, dans de nouvelles poules. Dans l'onglet **Format** du tournoi, sous
**Tours de poules**, vous choisissez pour chaque tour combien passent, et comment compte le classement final : le dernier
tour seulement, ou tous.

Un tableau après des tours de poules ne prend que des combattants du dernier tour.

**Niveau supérieur et niveau inférieur.** Ceux qui ne passent pas peuvent combattre aussi, dans leurs propres poules. Vous
décidez de ce que valent ces poules : une place au classement seulement, quelques places au tour suivant, ou un classement
commun avec le niveau supérieur. Les étapes sont dans [Faire les poules](/guide/pools).

## Les rondes suisses

Personne n'est éliminé. Tout le monde fait le même nombre de rondes, et à chaque ronde vous rencontrez quelqu'un qui a à
peu près le même bilan que vous. Après quelques rondes, les meilleurs sont en haut.

- **Nombre de rondes** : de 3 à 9. MyClash en propose un selon votre effectif : 3 pour 8 combattants, 4 pour 16, 5 pour 32.
- **Les points** : une victoire donne 3, un nul 1, une défaite 0. Ils se changent jusqu'à ce que la deuxième ronde existe.
- **Un nombre impair de combattants** : à chaque ronde, l'un d'eux n'a pas d'adversaire et reçoit 3 points. C'est le moins
  bien classé qui ne l'a pas encore eu.
- **Personne ne se rencontre deux fois**, tant qu'on peut l'éviter.
- **À égalité de points ?** MyClash compare les résultats des adversaires rencontrés (_Buchholz_, puis
  _Sonneborn-Berger_), puis suit le règlement. L'onglet **Configurer** permet de changer cet ordre.

La ronde suivante s'apparie seule à la fin du dernier combat de la ronde. Vous manquez de temps ? **Figer le classement**
arrête plus tôt, et le classement reste tel quel.

![Les réglages des rondes suisses d'un tournoi](../../../assets/guide/12-swiss.png)

## L'élimination simple

Qui perd est éliminé. Le vainqueur passe seul au tour suivant.

- **La taille** : jusqu'à 128 combattants, avec un petit tour avant s'il y en a quelques-uns de trop.
- **Le bronze** : les deux perdants des demi-finales se disputent la troisième place. Ce combat existe toujours à partir de
  4 combattants.
- **Le nombre n'est pas 4, 8, 16 ou 32 ?** Certains font un combat de plus, ou sont exemptés. Voir
  [Les têtes de série et les tirages](/guide/seeding), qui dit aussi qui rencontre qui.

16 combattants font 16 combats, bronze compris. 8 combattants en font 8.

## La double élimination

Il faut perdre deux fois pour être éliminé. Après une première défaite, on va au _tableau des repêchages_. Cela demande à peu
près deux fois plus de combats qu'une élimination simple.

**La seconde chance joue pour** décide jusqu'où on peut revenir :

- **L'or** : le survivant des repêchages rencontre le vainqueur du tableau principal en **grande finale**. Activez **Grande
  finale avec reset** pour être juste avec ce vainqueur, qui n'a pas encore perdu : il faut alors le battre deux fois.
- **Le bronze** : la finale du tableau principal décide de l'or et de l'argent. Les repêchages jouent pour la troisième place.
  La journée est plus courte.

**Seconde chance à partir de** dit qui a droit à cette seconde chance : **Tout le monde**, ou seulement les 32, 16 ou 8
derniers. Ceux qui perdent avant sont éliminés tout de suite.

Il n'y a pas d'exemptés. Si le nombre n'est pas une puissance de deux, certains combattants font d'abord un petit tour, et qui
y perd est éliminé.

![Les réglages d'un tableau à double élimination](../../../assets/guide/12-double-elim.png)

## Lequel choisir

- _Une soirée de club, un temps court_ : **Poules seules**. Tout le monde combat plusieurs fois, et personne n'attend
  longtemps.
- _Un open classique de 16 à 60 combattants_ : **Poules, puis élimination simple**.
- _Beaucoup de monde, deux jours_ : **Deux tours de poules, puis élimination simple**.
- _Tout le monde doit combattre autant, et vous êtes nombreux_ : **Système suisse, puis élimination simple**.
- _Un mauvais combat ne doit pas finir la journée_ : **Poules, puis élimination double**, avec la seconde chance pour le
  bronze.

Combien de temps cela prend-il ? Voir [Préparer votre événement](/guide/planning).

## En changer plus tard

Ouvrez les réglages du tournoi, onglet **Format**. Dès qu'une partie existe, les cartes sans elle sont fermées : supprimez
d'abord cette partie. Un tableau dont aucun combat n'a commencé peut encore changer ; MyClash demande d'abord, puis le
supprime.

## Les équipes

Un tournoi par équipes peut utiliser les poules, les tours de poules et l'élimination simple. La double élimination et les
rondes suisses ne prennent pas d'équipes.
