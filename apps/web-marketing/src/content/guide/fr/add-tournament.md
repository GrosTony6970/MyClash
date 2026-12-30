---
title: Ajouter un tournoi
description: 'Ajouter un tournoi à votre événement : arme, règlement, format des matchs.'
order: 5
section: steps
---

**Ce que vous allez faire :** ajouter un tournoi à votre événement et choisir son arme, son
règlement et le format de ses matchs.

Un événement contient un ou plusieurs tournois : par exemple un tournoi d'épée longue et un de
sabre.

## Créer le tournoi

Sur votre événement, ouvrez **Tournois** et cliquez sur **Créer un tournoi**. Le formulaire a
trois étapes : **Tournoi**, **Format**, **Règles des matchs**.

![La première étape du formulaire de création de tournoi, Tournoi](../../../assets/guide/02-tournament-form.png)

1. **Tournoi**
   - **Partir de**, en haut : choisissez un tournoi que votre club a déjà organisé, et les trois étapes
     se remplissent avec son format, ses règles de combat, ses limites et ses places d'arbitre. Ses
     lieux, ses combattants, ses poules et ses combats ne viennent pas. Avec **Rien**, vous partez des
     réglages habituels. La liste apparaît dès que votre club a un tournoi, et seulement tant que le
     brouillon n'est pas enregistré.
   - **Combattants individuels** ou **Équipes**, puis le **Nom**. Le **Slug URL** est tiré du nom,
     et l'**Arme** est devinée à partir de lui. Vérifiez les deux.
     Pour des équipes, voir [Les tournois par équipes](/guide/team-tournaments).
   - **Couleur du tournoi** : un petit point à côté du nom, sur tous les écrans de votre espace.
   - **Participants max.** et **Liste d'attente max.**, si vous voulez une limite. Une limite de
     liste d'attente n'a de sens qu'avec une limite de participants.
   - Dès que vous cliquez sur **Suivant** ici, le tournoi est enregistré en brouillon.
2. **Format** : ce que le tournoi déroule, choisi sur une carte avec un petit dessin.
   - **Poules, puis élimination simple** (le plus courant), **Poules, puis élimination double**,
     **Poules seules**, **Système suisse, puis élimination simple**, **Tableau seul**, ou **Deux
     tours de poules, puis élimination simple**. **Personnalisé** compose le vôtre : un début
     (poules, système suisse, poules puis système suisse, ou aucun) et un tableau (aucun,
     élimination simple ou double). Un tournoi par équipes a quatre cartes : poules puis
     élimination simple, poules seules, tableau seul, deux tours de poules puis élimination simple.
   - **Taille des poules** et **Taille du tableau** : le point de départ de **Générer les poules**
     et de **Générer le tableau**. Laissez-les vides et la page choisit.
   - Puis le lieu de chaque partie du format.
   - Les pages suivent le format : le menu ne montre que ce qu'il contient, la page Tableau construit
     son tableau, et le reste est refusé avec un lien vers ici. Dès que les poules ou le tableau
     existent, les cartes sans elle sont fermées, avec la raison. Un tableau dont aucun combat n'a
     commencé peut encore changer : l'enregistrement demande d'abord, puis le supprime.

   ![Les cartes de format du formulaire de nouveau tournoi](../../../assets/guide/04d-format-cards.png)

3. **Règles des matchs**
   - Le **Règlement** vient en premier : la façon de compter un combat. Il démarre sur **TF_v1**, et
     un choix s'applique tout de suite, car chaque règlement apporte ses propres règles des matchs.
   - **Règlement de pénalités** : la liste des pénalités que propose la tablette de score. Avec
     **Aucun**, la liste de votre événement s'applique, ou la liste FFAMHE 2026 intégrée si
     l'événement n'en a pas.
   - Ensuite, la limite de points, le chronomètre, le temps et les manches de chaque format, les
     doubles touches et les contre-frappes. Pour un tournoi par équipes, choisissez d'abord comment
     se déroule un match d'équipe : **Relais**, **Survivant** ou **Série de duels**.
   - **Comparer des poules de tailles différentes**, à la fin de la partie **Score**, classe les poules
     par combat. Tous les règlements l'ont, sauf TF_v1. [Les formats](/guide/formats) l'explique avec un
     exemple. Comme les autres règles, elle se verrouille dès qu'un combat a commencé.
   - Cochez **Publier à la fin** si vous voulez qu'il soit public tout de suite, puis cliquez sur
     **Terminer**. Les paramètres du tournoi s'ouvrent.

   ![La troisième étape du formulaire de nouveau tournoi, Règles des matchs](../../../assets/guide/02-tournament-match-rules.png)

**Annuler** demande quoi faire du brouillon : le supprimer, ou le garder pour plus tard. Un brouillon
gardé montre **Reprendre la configuration** dans la liste.

## Modifier les réglages plus tard

Chaque tournoi a une page **Paramètres du tournoi** avec les trois mêmes onglets, plus **Tablette
d'arbitrage** (les couleurs des côtés et les boutons de la tablette), **Valeurs du règlement**,
**Verrouillage auto** et **Récap**. Le logo du tournoi est dans l'onglet **Tournoi**, et ses règles
de forfait dans **Règles des matchs**. L'onglet **Tournoi** dit aussi quels combats peuvent être
présentés sur l'écran de la salle (voir [Les écrans dans la salle](/guide/venue-screens)). Modifiez
ce qu'il faut et cliquez sur **Enregistrer**.

Pour retirer un tournoi, utilisez **Supprimer** dans la liste. MyClash dit d'abord ce qui part avec
lui, et propose **L'archiver plutôt**, qui garde tout et retire le tournoi des pages publiques.

![La page de réglages d'un tournoi](../../../assets/guide/02-tournament-settings.png)

## Les boutons de la tablette

Un tournoi prend ses boutons dans son règlement. Pour les changer dans ce tournoi seulement, ouvrez ses
paramètres, onglet **Tablette d'arbitrage**. Il y a deux listes : **Boutons de touche propre**, et **Boutons de
contre-frappe** quand le règlement a la contre-frappe. L'aperçu à côté suit ce que vous tapez.

![L'onglet Tablette d'arbitrage : les boutons de touche propre et de contre-frappe, avec leurs noms, leurs points et la case Sur la tablette, à côté d'un aperçu (en anglais ici)](../../../assets/guide/02-tournament-pad-buttons.png)

- **Cible** : le nom sur le bouton, au-dessus des points. Vide, la tablette montre les points seuls. Un bouton de
  contre-frappe a un deuxième nom, **Cible de la contre-frappe**, pour l'endroit touché par la riposte.
- **Valeur du point** : un nombre entier de 1 à 10. Une contre-frappe en a deux : **Point attaquant**, et **Point
  défenseur**, qui peut aussi être à 0. Un nombre faux affiche sa raison, et rien n'est enregistré.
- **Sur la tablette** : décochez la case pour cacher un bouton sans le perdre.

Quatre choses à surveiller :

- **Deux boutons qui valent autant ont besoin de deux noms.** Sinon, le marqueur ne les distingue pas, et les
  statistiques non plus.
- **Un autre règlement remplace vos boutons** par les siens. Changez d'abord le règlement, puis les boutons.
- **Les points se verrouillent dès qu'un combat a commencé**, comme les autres règles de score. Les noms, non.
  Mais un combat déjà commencé garde les noms de son début, et une touche déjà enregistrée garde le sien.
- **Un tournoi compté en venues** montre un seul bouton **+1** par combattant, quoi que dise cette liste.

<aside class="guide-warn">
  <p><strong>Difficile à annuler.</strong> Le slug URL du tournoi est verrouillé dès sa création.
  Et une fois un combat commencé, le règlement et les règles de score ne se changent plus
  librement : seul le propriétaire de l'organisation le peut, avec
  <strong>Modifier le règlement</strong> et une raison publique. Fixez les règles avant le premier
  combat.</p>
</aside>
