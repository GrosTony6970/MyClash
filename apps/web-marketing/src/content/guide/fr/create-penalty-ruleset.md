---
title: Créer un règlement de pénalités
description: "Votre propre liste de pénalités : les cartons, ce qu'ils coûtent, ce que fait un forfait, un exemple complet, et les limites."
order: 19
section: concepts
---

**Ce que vous allez apprendre :** écrire votre propre liste de pénalités, et ce qu'elle peut faire ou non.

Un règlement de pénalités dit quelles fautes la tablette de score propose, quel carton chacune vaut, ce
que coûte un carton, et ce qui se passe quand un combattant déclare forfait. Si vous n'en créez pas, vos
tournois utilisent la liste FFAMHE intégrée.

Il faut le rôle **Administrateur**, ou **Propriétaire**.

## L'idée : des groupes et des récidives

Les pénalités sont rangées en **groupes**. Dans un groupe, chaque nouvelle faute vaut le carton suivant.

Prenez un groupe de deux pénalités, « Sortie de piste » et « Retard sur la piste », chacune avec un carton
jaune, puis un rouge. Anna sort de la piste : jaune. Plus tard dans le même combat, elle revient en
retard : c'est sa deuxième faute _du groupe_, elle prend donc le carton rouge. Le dernier carton d'une
ligne se répète sans fin.

Mettez deux fautes dans le même groupe si elles doivent s'additionner. Mettez-les dans deux groupes si
elles ne doivent pas.

## Étape par étape

Dans le menu de votre organisation, ouvrez **Rulesets**, puis **Rulesets de pénalités**. Cliquez sur
**Nouveau ruleset de pénalités**. Pour partir de la liste intégrée, ouvrez **Découvrir** et cliquez sur
**Adopter** à côté d'elle : vous obtenez une copie modifiable.

**1. Nommez-le.** Remplissez **Nom**, et un **Code** court comme `penalites_club`. Le **Code** et la
**Version** ne changent plus après l'enregistrement.

**2. Choisissez combien de temps les fautes s'additionnent**, avec **Portée d'accumulation** :

- **Par match** : chaque combat repart de zéro.
- **Par tournoi** : un carton jaune du premier combat de poule compte encore en finale.
- **Par phase** : un carton jaune compte jusqu'à la fin des poules, ou des rondes suisses, ou du tableau. La
  partie suivante repart de zéro, et un nouveau tour de poules aussi.

Dans un tournoi par équipes, le compte repart toujours à zéro à chaque combat.

**3. Donnez un prix aux cartons**, sous **Coûts des cartons & portée du forfait**. Le nombre s'ajoute au
score du combattant qui reçoit le carton. Donc −1 lui retire un point, et 0 ne coûte rien. L'adversaire ne
gagne rien. Les valeurs habituelles sont 0 pour le jaune, −1 pour le rouge et 0 pour le noir.

**4. Dites ce que fait un carton noir**, la première fois et la deuxième :

- **Fin du match** : le combattant perd le combat.
- **Fin du tournoi** : le combattant sort du tournoi.
- **Aucun forfait** : le carton est noté, et le combat continue.

![Le prix de chaque carton, et ce que font le premier et le deuxième carton noir](../../../assets/guide/19-penalty-costs.png)

**5. Réglez les forfaits.** Pour une blessure, un abandon et une faute de comportement, choisissez comment
compte le combat, et ce que devient ensuite le combattant. Vous pouvez aussi disqualifier un combattant
après un certain nombre de forfaits. Les valeurs déjà en place conviennent à la plupart des clubs : une
blessure garde le score du moment, les deux autres sont une défaite 0–6.

![Les règles de forfait, pour chacune des trois raisons](../../../assets/guide/19-penalty-forfeits.png)

**6. Ajoutez les pénalités**, sous **Entrées**. Voici une petite liste à recopier :

| Groupe | Réf | Nom court           | Cartons           |
| ------ | --- | ------------------- | ----------------- |
| 1      | 1-1 | Sortie de piste     | Jaune, puis rouge |
| 1      | 1-2 | Retard sur la piste | Jaune, puis rouge |
| 2      | 2-1 | Action dangereuse   | Rouge, puis noir  |

1. Cliquez sur **Ajouter un groupe**. Il arrive avec une ligne vide et un carton jaune. Donnez un nom au groupe
   si vous voulez, par exemple « Comportement » : la tablette de score l'affiche.
2. Remplissez **Réf**, **Nom court** et **Description**. Le nom court est ce que voit le marqueur.
3. Ajoutez des cartons avec **+Y** (jaune), **+R** (rouge) et **+B** (noir). Le **−** retire le dernier.
   Pour la première ligne, cliquez une fois sur **+R**.
4. Cliquez sur **Ajouter une entrée** pour la deuxième ligne du groupe, puis sur **Ajouter un groupe** pour
   la troisième.

![La liste de l'exemple : deux groupes, trois pénalités et leurs cartons](../../../assets/guide/19-penalty-entries.png)

Faites glisser une ligne par sa poignée pour changer sa place ou son groupe.

**7. Enregistrez** avec **Nouveau ruleset de pénalités**. Il est prêt tout de suite. Choisissez-le dans un
tournoi, dans **Règles des matchs**, sous **Règlement de pénalités**.

**La colonne Réf.** Chaque référence doit être différente dans toute la liste, avec 20 lettres, chiffres, tirets
ou soulignés au plus : ni point, ni espace. Si l'une est fausse, MyClash dit laquelle et n'enregistre rien.

## Possible, et pas possible

| Possible                                                           | Pas possible                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Autant de groupes et de pénalités que nécessaire                   | Une quatrième couleur de carton                                                |
| Toute suite de cartons : jaune-jaune-rouge, noir direct…           | Un prix pour une seule pénalité : le prix va avec la couleur                   |
| Un prix par couleur, ou aucun                                      | Donner des points à l'adversaire                                               |
| Des fautes qui s'additionnent sur un combat, une phase, le tournoi | Un compte différent pour une seule pénalité                                    |
| Vos règles pour la blessure, l'abandon et le comportement          | Modifier la liste une fois qu'un événement ou un tournoi l'utilise : clonez-la |
| Partir d'une copie de la liste FFAMHE, nommer vos groupes          | Changer le code ou la version après le premier enregistrement                  |

Le nombre de réclamations d'un combattant n'est pas dans cette liste : c'est un réglage de chaque tournoi
(voir [Les règlements](/guide/rulesets)).

## Ensuite

- **Le modifier.** Tant que rien ne l'utilise, cliquez sur **Éditer**. Après, il est figé : cliquez sur
  **Cloner**, donnez un nouveau code à la copie, et modifiez la copie.
- **Le partager.** Si **Visible aux autres organisations** est coché, les autres clubs le voient tout de
  suite, et peuvent en faire leur copie. Personne ne le relit avant.
- **Pendant le tournoi,** la liste est verrouillée dès que le tournoi a commencé. Choisissez-la avant le
  premier combat.
