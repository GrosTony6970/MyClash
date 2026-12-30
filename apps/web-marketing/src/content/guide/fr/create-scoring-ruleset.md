---
title: Créer un règlement de score
description: "Chaque partie du formulaire, un exemple complet à recopier, et ce qu'un règlement de score peut faire ou non."
order: 18
section: concepts
---

**Ce que vous allez apprendre :** écrire votre propre règlement de score, étape par étape, et ce qu'il
peut faire ou non.

Un règlement de score répond à trois questions : que vaut une touche, comment une poule classe ses
combattants, et qui passe devant quand deux d'entre eux sont à égalité. Les règlements fournis par
MyClash sont décrits dans [Les règlements](/guide/rulesets). Créez le vôtre seulement si aucun ne convient.

Il faut le rôle **Administrateur**, ou **Propriétaire**.

## L'exemple de cette page

Un club veut une règle simple : une touche à la tête vaut 3, au torse 2, au bras ou à la jambe 1. En
poule, chaque victoire donne 3 points. On ajoute les points des touches, et chaque double en coûte un.

> Score = victoires × 3 + points des touches − doubles

## Étape par étape

Dans le menu de votre organisation, ouvrez **Rulesets**, puis **Rulesets de score**. Cliquez sur **Nouveau
ruleset**. Pour partir d'un règlement existant, cliquez plutôt sur **Cloner** à côté de lui. Le clone d'un
règlement fourni par MyClash s'ouvre avec sa formule et ses départages déjà remplis, et classe les poules
exactement comme lui tant que vous ne changez rien.

**1. Nommez-le.** Remplissez **Nom** et **Description**. Laissez la **Version** à 1.0.0.

**2. Réglez les cibles.** Chaque cible devient un bouton sur la tablette de score, avec son nom au-dessus de
ses points. Renommez les deux premières **Tête**, 3 points, et **Torse**, 2 points. Cliquez sur **Ajouter une cible** pour **Membre**, 1
point.

![Trois cibles : Head (tête) 3 points, Torso (torse) 2, Limb (membre) 1](../../../assets/guide/18-scoring-targets.png)

**3. Décidez de la contre-frappe.** Cochez **Ce règlement utilise la contre-frappe** si vos arbitres la
comptent. Choisissez ensuite :

- la **Valeur de la riposte** : **Valeur fixe** donne les mêmes points où que la riposte arrive. **Valeur de
  la cible touchée** donne les points de la cible.
- le **Mode de contre-frappe par défaut** : avec **Complet**, les deux combattants gardent leurs points.
  Avec **Déductif**, la riposte se retire de la première touche, jamais sous 0, et l'autre combattant ne
  marque rien.

![Les réglages de la contre-frappe : une valeur fixe de 1, en mode Complet](../../../assets/guide/18-scoring-afterblow.png)

Une touche à la tête qui vaut 3, avec une riposte qui vaut 1, donne 3–1 en **Complet** et 2–0 en
**Déductif**.

La contre-frappe décide aussi du nombre de boutons de la tablette. Avec les trois cibles de l'exemple :

| Contre-frappe                  | Boutons sur la tablette                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Aucune                         | 3 touches propres : Tête +3, Torse +2, Membre +1                                                               |
| **Valeur fixe**                | les 3 mêmes, et 3 contre-frappes, une par cible de la première touche                                          |
| **Valeur de la cible touchée** | les 3 mêmes, et 9 contre-frappes : chaque première touche avec chaque riposte. « Torse Membre » nomme les deux |

Huit cibles donneraient 64 boutons de contre-frappe. Gardez peu de cibles si vous comptez la riposte à la
valeur de la cible touchée, ou cachez les boutons inutiles ([Les boutons de la
tablette](/guide/add-tournament#les-boutons-de-la-tablette)).

**4. Laissez les constantes.** **Constantes** et **Pénalité de double touche** contiennent des nombres que
votre formule peut utiliser. Ils ne font rien tant que vous ne les mettez pas dans la formule. L'exemple
n'en a pas besoin.

**5. Construisez la formule.** Sous **Formule de score**, vous construisez en cliquant. Chaque clic ajoute un
mot à la fin de la ligne. Cliquez sur un mot de la ligne pour l'enlever ; **Effacer** vide la ligne.

Pour l'exemple, cliquez dans cet ordre :

1. **Victoires**, puis **\***
2. tapez 3 dans la case du nombre, puis **Ajouter un nombre**
3. **+**, puis **Points des touches**
4. **-**, puis **Doubles**

![La formule terminée : victoires × 3 + points des touches − doubles, avec les mots et les signes à cliquer](../../../assets/guide/18-scoring-formula.png)

La ligne du dessous vous relit la formule. **Scores d'exemple**, plus haut dans la page, montre quatre
combattants inventés avec leur score : vérifiez que l'ordre vous paraît juste.

![Les scores d'exemple : quatre combattants inventés, le meilleur en premier](../../../assets/guide/18-scoring-check.png)

**6. Départagez les égalités.** Sous **Tie-breakers**, la première ligne sépare deux combattants qui ont le
même score, la deuxième sert s'ils sont encore à égalité, et ainsi de suite. Gardez **Victoires**, **Plus
haut**. Cliquez sur **Ajouter un tie-breaker**, choisissez **Doubles**, et cliquez sur **Plus haut** pour
passer à **Plus bas**.

![Deux départages : le plus de victoires, puis le moins de doubles](../../../assets/guide/18-scoring-ties.png)

**7. Enregistrez** avec **Nouveau ruleset**. Il est prêt tout de suite. Choisissez-le dans un tournoi, dans
**Règles des matchs**, sous **Règlement**.

## Ce que MyClash enregistre d'une touche

Chaque touche garde ses points **et les noms de son bouton**. Vous les relisez dans l'historique des échanges, sur
la page publique du combat, dans les statistiques et dans le tableau des touches à télécharger. Donnez donc deux
noms différents à deux cibles de même valeur : avec seulement +1 et +1, personne ne distingue ensuite un bras
d'une jambe.

Les règlements fournis par MyClash n'enregistrent que les points : leurs boutons montrent **+2** et **+1**, sans
nom. Vous pouvez les nommer pour un tournoi ([Les boutons de la
tablette](/guide/add-tournament#les-boutons-de-la-tablette)).

## Les mots de la formule

| Mot                                       | Ce qu'il compte                                                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Victoires**, **Égalités**, **Défaites** | Les combats gagnés, nuls et perdus                                                                                                                           |
| **Points des touches**                    | Les _points_ des touches du combattant. Une touche à la tête en ajoute 3                                                                                     |
| **Points reçus**                          | Les points des touches adverses sur le combattant                                                                                                            |
| **Touches pour**, **Touches contre**      | Combien de _fois_ le combattant a touché en premier, et combien de fois ses adversaires l'ont fait. Chaque touche compte une fois, quelle que soit sa valeur |
| **Différence de touches**                 | Les touches pour, moins les touches contre                                                                                                                   |
| **Touches reçues**                        | Le compte de TF_v1 : combien de fois le combattant a été touché. Dans une contre-frappe, c'est celui qui a touché en premier qui compte comme touché         |
| **Doubles**                               | Les doubles auxquels le combattant a pris part                                                                                                               |
| **Pénalité double**                       | Ce que coûtent les doubles, selon la règle choisie dans **Pénalité de double touche**                                                                        |

Trois choses à savoir :

- Les multiplications et les divisions passent avant les additions et les soustractions, comme à l'école.
  Les parenthèses changent cet ordre.
- **au moins** pose un plancher : « Touches reçues au moins 1 » ne descend jamais sous 1. Mettez-le entre
  parenthèses sous une division.
- Une division par zéro n'échoue pas : le haut de la division est gardé tel quel.

**La pénalité de double touche.** Au lieu d'un point par double, chaque double peut coûter plus que le
précédent. Choisissez une règle dans la section, puis utilisez le mot **Pénalité double** dans la formule.

| Règle        | 1 double | 2 doubles | 3 doubles | 4 doubles |
| ------------ | -------- | --------- | --------- | --------- |
| `n`          | 1        | 2         | 3         | 4         |
| `n*(n-1)/3`  | 0        | 0,67      | 2         | 4         |
| `n*(n-1)/2`  | 0        | 1         | 3         | 6         |
| `floor(n/2)` | 0        | 1         | 1         | 2         |
| `0`          | 0        | 0         | 0         | 0         |

`n*(n-1)/3` est la règle fédérale, celle de TF_v1. `floor(n/2)` est celle de la Wessex League : un double sur
deux coûte 1.

**Compter les doubles** dit quels doubles la règle compte ensemble. Anna a un double dans chacun de trois
combats. Ben a trois doubles dans un seul combat. Avec `floor(n/2)` :

| Compter les doubles    | Anna perd | Ben perd |
| ---------------------- | --------- | -------- |
| **Sur toute la poule** | 1         | 1        |
| **Combat par combat**  | 0         | 1        |

## Les mots des départages

Un départage peut utiliser les mots ci-dessus, sauf **Points reçus** et **Pénalité double**. Il peut aussi
utiliser les points du score affiché, où les cartons et les forfaits comptent : **Points marqués**, **Points
concédés** et **Différence de points**. Chacun est une colonne du classement général : tout le monde peut vérifier
pourquoi un combattant est devant. Deux colonnes y ont un autre titre : **Points des touches** s'appelle
**Touches données**, et **Différence de points** s'appelle **Différence**.

## Un règlement sans égalité

Décochez **Un combat de poule peut finir sur une égalité** si vos règles veulent un vainqueur à chaque combat. Un
nouveau tournoi joue alors la mort subite quand un combat de poule est à égalité à la fin du temps, et MyClash
refuse les réglages qui enregistrent une égalité.

## Des poules de tailles différentes

Un tournoi sur votre règlement peut activer **Comparer des poules de tailles différentes** : le score est
alors divisé par les combats que chaque combattant a terminés ([Les formats](/guide/formats) montre
pourquoi). Le bon choix dépend de votre formule :

- **Oui, quand le score est un total.** Avec `victoires × 3 + points des touches − doubles`, plus de combats
  donnent plus de points : une poule plus grande est un avantage.
- **Non, quand la formule divise déjà par les touches.** Avec `points des touches ÷ touches reçues`, une poule
  plus grande ne donne aucun avantage. Diviser encore favoriserait la plus petite.

## Les autres valeurs de départ

**Valeurs par défaut du format d'assaut** contient les valeurs de départ d'un nouveau tournoi : limite de
points, chronomètre, temps de chaque combat, nombre de manches, limite de doubles. Ce n'est qu'un point de
départ : chaque tournoi peut les changer.

## Possible, et pas possible

| Possible                                                                                   | Pas possible                                                                                 |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| De 1 à 8 cibles, chacune de 1 à 10 points entiers                                          | Des demi-points, ou une cible à 0                                                            |
| Pas de contre-frappe, une contre-frappe fixe, ou à la valeur de la cible touchée           | Une règle de contre-frappe différente pour chaque cible                                      |
| Une formule avec les mots ci-dessus, des nombres, + − × ÷, des parenthèses et « au moins » | « Si … alors … », une racine carrée, ou des mots à vous                                      |
| Un double qui coûte plus cher à chaque fois, sur la poule ou combat par combat             | Une formule qui lit le chrono, l'âge, le club ou la note d'un combattant                     |
| Jusqu'à 16 départages, dans votre ordre                                                    | Un calcul à vous comme départage                                                             |
| Des valeurs de départ pour le chrono, la limite de points et les manches                   | Le prix des cartons : il est dans le [règlement de pénalités](/guide/create-penalty-ruleset) |
| L'utiliser tout de suite, sans rien demander à personne                                    | Le modifier une fois qu'un tournoi l'utilise : clonez-le                                     |

La formule se construit en cliquant, sans jamais taper de code. Une erreur ne peut donc rien casser :
MyClash refuse une formule qu'il ne sait pas lire.

## Ensuite

- **Le modifier.** Tant qu'aucun tournoi ne l'utilise, cliquez sur **Éditer**. Après, il est figé, pour que
  les anciens résultats restent vrais. Cliquez sur **Cloner**, modifiez la copie, et choisissez-la dans votre
  prochain tournoi.
- **Le partager.** **Soumettre pour revue** demande à l'équipe MyClash de le proposer aux autres clubs. Vos
  propres tournois n'attendent pas la réponse.
- **Le copier ailleurs.** **Exporter** l'enregistre dans un fichier, et **Importer** le relit.
- **Le supprimer.** Un règlement qu'un tournoi utilise est archivé à la place : il quitte votre liste, et le
  tournoi le garde.
