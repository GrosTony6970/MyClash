---
title: Un tournoi par équipes multi-armes
description: "Un relais par équipes où chaque combattant tire son arme à l'armurerie avant chaque combat : les huit réglages, le stock, un passage à l'armurerie, et ce que voient la tablette et le public."
order: 32
section: beyond
---

**Ce que vous allez apprendre :** comment régler un tournoi par équipes où chaque combattant tire
son arme avant chaque combat, comment mener le tirage, et comment le corriger.

Le format : des équipes de 3 combattent en relais. Chaque équipe part avec des points de vie, et
une touche retire des points à l'autre équipe. Une équipe à zéro perd. Les équipes changent de
combattant toutes les 30 secondes, et un combat dure 3 minutes au plus. Avant chaque combat contre
une nouvelle équipe, chaque combattant tire son arme à l'**Armurerie**.

## Les huit réglages

Créez un tournoi par équipes, puis réglez ceci sur sa page de réglages :

| Réglage                                           | Valeur                                            |
| ------------------------------------------------- | ------------------------------------------------- |
| **Taille d'équipe par défaut**                    | 3                                                 |
| **Direction du score**                            | Inverse (zéro perd)                               |
| **Plafond de points**                             | Les points de vie d'une équipe : 100 au plus      |
| **Mode chronomètre**                              | Décompte                                          |
| **Durée des poules, des brackets et des finales** | 180 secondes                                      |
| **Règle de changement**                           | Les deux équipes ensemble, toutes les 30 secondes |
| **Mode contre-frappe**                            | Complet                                           |
| **Ordre de passage à l'aveugle**                  | Activé ou non, à votre choix                      |

Les valeurs des cibles viennent du ruleset du tournoi. Quand le temps est écoulé, l'équipe qui a le
plus de points restants gagne. Un combat à égalité au temps suit la règle du tournoi pour un combat
à égalité.

Chaque équipe fixe son ordre (1, 2, 3) après le tirage des armes. L'ordre reste pour tout le
combat.

## Le stock

Sur l'onglet **Règles d'équipe**, activez l'**Armurerie**. Listez les armes et le nombre de
chacune : choisissez une arme dans la liste ou tapez la vôtre, comme « Épée de côté + rotella ».
Une armurerie compte 20 types au plus, de 1 à 99 de chacun.

L'armurerie et une arme par place ne vont pas ensemble : désactivez l'une pour utiliser l'autre.

## Un passage à l'armurerie

Ouvrez **Armurerie** dans le menu de l'événement. Un appel est un passage à l'armurerie : les
combattants des combats que vous cochez tirent ensemble, depuis le stock complet.

1. **Cochez les combats.** MyClash coche le prochain combat de chaque poule. Un combat de bracket
   doit avoir ses deux équipes. S'il y a plus de combattants que d'armes, la page dit combien n'en
   auront pas. L'appel démarre quand même.
2. **Lancez l'appel.** Tous les combattants des combats cochés sont dans une seule file.
3. **Tirez l'initiative.** Chaque combattant lance un dé à 20 faces : le plus haut choisit en
   premier. Les combattants à égalité relancent entre eux, et la page montre chaque lancer.
4. **Tirez les armes.** Dans l'ordre de la file, chaque combattant lance un dé qui a une face par
   type d'arme. Une face dont le type n'a plus d'arme est relancée. Le râtelier, sous la liste,
   montre ce qui reste.

Vous choisissez comment tirer, et les trois façons se mêlent dans un même appel :

- **Tirer pour tout le monde** : un seul appui tire l'étape pour toute la file.
- **Combattant par combattant** : un plein écran montre un combattant, son équipe et un grand bouton
  **Tirer**. Le dé tourne environ une seconde et s'arrête sur la face que MyClash a enregistrée.
  **Suivant** amène le combattant suivant. Si la page est rechargée, appuyez de nouveau sur
  **Combattant par combattant** : il s'ouvre sur le bon combattant.
- **Saisir les dés** : les combattants lancent de vrais dés à la table, et vous tapez chaque face et
  chaque arme. Vous pouvez taper les armes seules. Une arme tapée au-delà de son nombre est gardée,
  et sa ligne dit que le râtelier en compte moins.

Appuyez sur **Terminé** quand l'appel est fini. Un appel terminé reste visible, et ses combattants
peuvent encore être corrigés.

## Corrections et cartes bonus

Les cartes bonus se jouent hors de MyClash. Quand une carte change une arme, la ligne de chaque
combattant a ces boutons, à tout moment, même pendant le combat :

- **Relancer** : son arme revient d'abord au râtelier, et le combattant tire dans le râtelier tel
  qu'il est. Si le râtelier est vide, il garde son arme.
- **Échanger** : deux combattants de l'appel échangent leurs armes.
- **Choisir à la main** : n'importe quelle arme du stock, même au-delà de son nombre.
- **Corriger** : une face mal saisie (14 pour 17) est corrigée. L'historique garde les deux, et la
  file se trie à nouveau. L'arme reste : changez-la avec l'un des trois boutons ci-dessus.

## L'arbitre principal corrige les points

Une équipe a perdu 2 points par erreur, ou une carte bonus en rend ? Le marqueur ouvre **Actions du match** sur la
tablette, puis **Corriger le score**. Choisissez l'équipe et touchez **+** ou **−** : le nombre, ce sont les points
qu'il _reste_ à cette équipe. **+2** rend donc deux points, et **−2** en retire deux. Aucun combattant ne gagne
une touche.

Si l'arbitre principal nomme directement le vainqueur, utilisez **Décider du vainqueur**, au même endroit. Les
points restent tels quels, et les organisateurs sont prévenus.

## Ce que voient la tablette et le public

L'arme appartient au numéro du combattant dans son équipe, pour ce combat. La tablette du
marqueur, l'écran de la salle et la page publique du combat montrent l'arme de chaque combattant
pour le combat. La file et les lancers sont réservés aux organisateurs.

Si vous désactivez l'armurerie après un appel, les écrans cessent de montrer les armes. Réactivez-la
et elles reviennent.
