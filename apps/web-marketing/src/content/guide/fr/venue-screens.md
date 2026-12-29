---
title: Les écrans dans la salle
description: 'Les écrans à mettre sur une télé ou un projecteur dans la salle, comment les ouvrir, et ce que chacun affiche.'
order: 20
section: day
---

**Ce que vous allez apprendre :** quel écran mettre où, où trouver son adresse, et quoi vérifier
avant le jour J. Chaque écran est une page web : ouvrez-la dans le navigateur de l'ordinateur ou
de la télé qui pilote l'écran.

## L'écran de lice : un par lice

L'écran principal, pour le public et les combattants. Il affiche le combat de cette lice : les
deux combattants avec leur club, le score en grand, les cartons, le chrono, les échanges, et le
combat suivant. Quand un combat se termine, il passe seul au combat suivant de la lice après
quelques secondes. Quand il ne reste rien sur la lice, il affiche **En attente du prochain
assaut...**.

- **Adresse :** `app.myclash.fr/e/<votre événement>/lice/<lice>/display`. Elle est publique.
- **Où la trouver :** ouvrez **Staff événement**. Sur un compte tablette qui a des lices, **URLs
  affichage externe** liste **Affichage pour** chaque lice, avec **Copier URL**. Ou ouvrez **En
  direct**, dépliez la ligne d'une lice, et cliquez sur **Écran piste ↗**.
- **Ses commandes** apparaissent quand vous bougez la souris ou touchez l'écran, et se cachent
  après quelques secondes : **Changer de lice**, **⇄ Inverser les côtés** (met rouge et bleu dans
  l'autre sens, pour un écran qui regarde la lice depuis l'autre côté), **Plein écran**, et **Tous
  les affichages**.
- Il se met à jour en direct. Si la connexion tombe, il garde la dernière image et affiche **Plus
  de mise à jour** (ou **Mises à jour ralenties**) jusqu'à ce qu'il rattrape son retard.

## La liste des écrans

`app.myclash.fr/e/<votre événement>/display` ouvre **Affichages** : les combats **En direct**, et
**Choisir une lice** avec **Ouvrir l'affichage** pour chaque lice. Ouvrez-la sur l'ordinateur à
côté de la télé et choisissez la lice là. Son adresse est sur **Staff événement**, dans le panneau
**Connexion staff** : **Tous les affichages (choix de lice)**, avec **Copier URL**.

## Un combat sur un second écran, depuis la tablette

Quand vous ouvrez la tablette de score depuis votre espace (cliquez sur **Marquer** sur
un combat dans **Poules** ou **Tableau**, ou sur un combat dans **Planning**), elle affiche **↗ Affichage externe**. Ce bouton ouvre
le tableau de score du combat dans une nouvelle fenêtre : faites-la glisser sur le second écran et
cliquez sur **Plein écran**. Ici, **⇄ Inverser les côtés** est actif par défaut, pour un écran
tourné vers le public. La fenêtre suit la tablette au combat suivant.

![Le tableau de score qu'ouvre Affichage externe, côtés inversés : le combat de la lice 1, en pause avant sa première touche, avec le combat suivant en haut à droite. L'écran de lice a le même aspect.](../../../assets/guide/15-venue-scoreboard.png)

Un marqueur connecté avec un PIN n'a pas ce bouton : utilisez l'écran de lice. Dans **En
direct**, la ligne d'une lice a aussi **TV ↗**, qui ouvre le même tableau de score.

## Avant une finale : présenter les deux combattants

Pendant que l'arbitre parle à la salle, le marqueur montre les deux combattants sur l'écran de lice,
une étape à la fois :

1. le combattant rouge seul : la photo, le nom, le club, un texte court, et jusqu'à quatre chiffres
   (assauts gagnés dans ce tournoi, rang HEMA Ratings, médailles, taux de victoire) ;
2. le combattant bleu seul, de la même façon ;
3. les deux autour d'un **VS**, avec le nombre de fois où ils se sont rencontrés ;
4. leurs chiffres face à face.

Deux équipes sont présentées de la même façon, avec leurs logos, les assauts qu'elles ont gagnés et
les noms de leurs combattants.

- **Vous choisissez quels combats.** Dans les paramètres du tournoi, onglet **Tournoi** : **Présenter
  les combattants sur le grand écran**. Le réglage de départ est **Finale et petite finale** ; les
  autres choix sont **Désactivé**, **À partir des demi-finales** et **À partir des quarts de finale**.
  Seul un tournoi avec un tableau a ce réglage.
- **Le marqueur appuie.** Avant le début du combat, la tablette affiche **Présenter les combattants**.
  Ensuite, le bouton principal dit ce qui vient (**Suivant : …**), **Retour** revient d'une étape, et
  **Arrêter** ramène le tableau de score. **Démarrer** met fin à la présentation, à n'importe quelle
  étape. Rien n'avance tout seul.
- **L'écran de lice passe seul à ce combat,** même quand un autre est prévu avant lui. Un combat en
  cours passe toujours en premier.
- **Il faut le réseau.** Sans réseau, les boutons sont éteints, et on marque comme d'habitude. Si la
  tablette perd le réseau pendant une présentation et que le combat commence, l'écran garde la
  présentation jusqu'au retour de la tablette.
- **Ce qui manque n'est pas affiché.** Sans photo, l'écran montre les initiales. Le taux de victoire
  s'affiche à partir de 10 combats.

### Les textes courts des combattants

Un combattant écrit une ligne sur son propre profil (voir
[Pour vos combattants](/guide/for-fighters)). Elle s'affiche sans que personne ne la valide : lisez
donc les textes avant le jour J.

Ouvrez **Participants**, puis **Textes du grand écran** (_Éditeur_ ou plus). La liste montre les
combattants des tournois qui peuvent présenter un combat, avec le texte que l'écran affichera ; elle
apparaît dès qu'un tel tournoi a un combattant. Une équipe n'a pas de texte. Pour chaque combattant :

- **Changer pour cet événement** écrit un autre texte, même pour un combattant qui n'en a pas ;
- **Masquer** n'affiche aucun texte ;
- **Utiliser le texte du profil** revient à celui du combattant.

Ce que vous changez ne vaut que pour votre événement : le profil du combattant ne change pas. Vous
pouvez le faire aussi pendant la présentation : un texte à l'écran disparaît ou change en une dizaine
de secondes.

## Le mur : toutes les lices d'un coup

Pour votre propre table : une ligne par lice, celles qui ont besoin de vous d'abord, avec le
score, l'état du combat, le chrono et le retard de la lice. Il se rafraîchit toutes les quelques
secondes.

- **Adresse :** `admin.myclash.fr/display/wall/<numéro de l'événement>`. Le numéro de
  l'événement est le long code après `/events/` dans l'adresse de votre espace. Aucun bouton ne
  mène à cet écran : tapez l'adresse.
- Il faut être connecté à votre espace avec le rôle **Teneur de score** ou plus.

![Le mur : la lice 1 avec un combat en pause, la lice 2 avec un combat programmé](../../../assets/guide/15-live-wall.png)

## Pour les téléphones : la page En direct

`app.myclash.fr/e/<votre événement>/live` affiche chaque lice, son combat et le suivant. Elle est
faite pour les téléphones des spectateurs, pas pour une télé. Pendant l'événement, sa page
affiche un bouton **En direct** qui y mène.

## Avant le jour J

- **Un événement de test ou un brouillon est caché.** Ses écrans publics affichent une page introuvable,
  sauf si le navigateur est connecté à MyClash avec un compte de votre organisation : connectez-vous
  d'abord sur `app.myclash.fr`.
- **Un écran affiche ce que le serveur sait.** Une tablette qui marque sans réseau envoie ses
  touches au retour du réseau ; l'écran les affiche à ce moment-là.
- **Essayez chaque écran sur la vraie télé,** avec le réseau de la salle, avant le premier combat.
  Donnez aux écrans une connexion fiable : quand elle tombe, l'image se fige.
