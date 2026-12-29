---
title: Les règlements
description: 'Ce que décide un règlement, et les règlements de score et de pénalités que MyClash fournit.'
order: 17
section: concepts
---

**Ce que vous allez apprendre :** ce que décide un règlement, ceux que MyClash fournit, et quand créer le
vôtre.

Un tournoi a deux règlements :

- un **règlement de score** : ce que vaut chaque touche, comment se classe une poule, et les
  boutons qu'affiche la tablette de score ;
- un **règlement de pénalités** : la liste des pénalités que propose la tablette, et le carton que
  vaut chaque récidive.

Ouvrez **Rulesets** dans le menu de votre organisation pour les voir tous.

![La page Rulesets d'une organisation](../../../assets/guide/11-rulesets.png)

## Les règlements de score intégrés

- **TF_v1** : une touche profonde vaut 2, une touche superficielle 1. Le score de poule, ce sont
  les victoires (3 chacune) plus les points marqués, divisés par les touches reçues plus une
  pénalité qui grandit avec les doubles (jamais par moins de 1). Les poules se classent selon ce score, puis les
  victoires, puis le moins de doubles, puis le moins de touches reçues.
- **Wins only** (« victoires seules ») : une seule cible, qui vaut 1. Les poules se classent selon les
  victoires, puis la différence de points, puis les points marqués.
- **Wessex League** : une victoire donne 3 points, un nul 1. À égalité, la meilleure différence de
  touches, puis le moins de doubles.
- **Wessex League (doubles penalty)** : la même chose, mais un double sur deux dans un combat coûte 1
  point aux deux combattants. Le premier double d'un combat est gratuit.
- **Wessex League (wins only)** : une victoire donne 1 point, et un combat de poule ne peut pas être réglé
  pour finir sur un nul. À égalité, la meilleure différence de points, puis le moins de doubles. Un nul
  reste possible dans de rares cas (des manches ou une série de duels à égalité, un forfait que votre
  règlement de pénalités compte comme un nul) : il donne 0.

**Un exemple.** Anna gagne 3 combats et fait 1 nul. Un de ses combats a eu 2 doubles. Elle a 10 points avec
**Wessex League**, 9 avec la pénalité de doubles, et 3 avec les victoires seules.

Les trois règlements Wessex League partent des cibles et de la contre-frappe de TF_v1.

### Ce que comptent les colonnes de touches

- **Touches pour** et **Touches contre** comptent combien de fois chaque combattant a touché _en
  premier_. Chaque touche compte une fois, quelle que soit la cible. Les doubles ne comptent pas.
- **Différence de touches**, ce sont les touches pour moins les touches contre.
- **Touches reçues**, la colonne de TF_v1, est un autre compte. Dans une contre-frappe, elle compte une
  touche sur celui qui a touché en premier, car la contre-frappe est arrivée sur lui. Les autres colonnes
  font l'inverse : celui qui a touché en premier gagne une touche pour, et l'autre une touche contre.

## Votre propre règlement de score

Aucun ne convient ? [Créer un règlement de score](/guide/create-scoring-ruleset) parcourt le
formulaire avec un exemple, et liste ce qui est possible et ce qui ne l'est pas.

![Le formulaire de création d'un règlement de score personnalisé](../../../assets/guide/11-ruleset-new.png)

## Les règlements de pénalités

Celui intégré est **Penalty - Tournois fédéraux FFAMHE** : 28 pénalités en 5 groupes, comptées par
combat. Un carton jaune ne coûte rien, un carton rouge coûte un point, et un carton noir fait perdre
le combat ; un second carton noir sort le combattant du tournoi. Dans un groupe, chaque récidive
vaut le carton suivant de la liste, et le dernier carton se répète.

Pour écrire votre propre liste, voir [Créer un règlement de pénalités](/guide/create-penalty-ruleset).

## Une fois qu'un règlement est utilisé

Un règlement qu'un tournoi utilise est figé, pour que les anciens résultats restent vrais. Cela vaut pour le
score comme pour les pénalités. Pour le changer, cliquez sur **Cloner** et travaillez sur la copie.

## Les réclamations

Dans les paramètres d'un tournoi, onglet **Tablette d'arbitrage**, **Limite de réclamations** limite les
réclamations par combattant et par combat (vide = pas de limite).
**Pénalité proposée au-delà de la limite** choisit la pénalité que propose la tablette quand un
combattant réclame encore une fois.

<aside class="guide-warn">
  <p><strong>Difficile à annuler.</strong> Dès qu'un combat d'un tournoi a commencé, son règlement
  est verrouillé. Seul le propriétaire de l'organisation peut le changer, avec
  <strong>Modifier le règlement</strong> et une raison publique.</p>
</aside>
