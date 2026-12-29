---
title: Utiliser MyClash depuis Claude
description: 'Connecter votre Claude à MyClash : poser des questions sur vos combats ou votre événement, et laisser Claude préparer des changements que vous approuvez.'
order: 37
section: beyond
---

**Ce que vous allez apprendre :** connecter Claude à votre compte MyClash, ce que vous pouvez lui demander, et
comment un changement est approuvé.

Claude est un assistant IA fait par Anthropic. Une fois connecté, il lit ce que _vous_ pouvez lire sur MyClash, et
répond avec des mots simples. Si vous organisez un événement, il peut aussi préparer des changements, que vous
approuvez dans la conversation.

Cela utilise votre propre compte Claude. C'est à part des outils IA de MyClash (voir
[Les fonctions IA](/guide/ai-features)), et votre club n'a besoin d'aucune clé IA.

## Le connecter

Il vous faut un compte MyClash et un compte Claude. L'offre gratuite de Claude permet un connecteur de cette
sorte.

1. Sur un ordinateur, ouvrez [claude.ai/customize/connectors](https://claude.ai/customize/connectors), ou cliquez
   sur **Plugins** dans le menu de Claude et choisissez **Connectors**.
2. Cliquez sur **Add**, puis sur **Add custom connector**. (Selon la langue de votre Claude, ces boutons sont
   traduits.)

   ![Le menu Add de Claude, avec Add custom connector](../../../assets/guide/37-claude-add-menu.png)

3. Collez cette adresse dans **Server URL** :

   ```text
   https://api.myclash.fr/api/v1/mcp
   ```

   Claude prévient qu'Anthropic n'a pas vérifié ce connecteur. Il le dit pour tout connecteur ajouté à la main.
   Vérifiez que l'adresse est exactement celle ci-dessus, puis cliquez sur **Continue**.

   ![La fenêtre de Claude pour ajouter un connecteur, avec l'adresse de MyClash et l'avertissement](../../../assets/guide/37-claude-address.png)

4. Si Claude demande un nom, écrivez MyClash. Laissez la méthode de connexion telle quelle, et cliquez sur **Add**.
5. Claude ouvre MyClash. Connectez-vous si on vous le demande, lisez la page, et cliquez sur **Autoriser**.

![La page qui demande votre accord, avec les boutons Autoriser et Refuser (en anglais ici)](../../../assets/guide/37-claude-approve.png)

MyClash est alors dans votre liste de connecteurs, avec son adresse, api.myclash.fr.

![La liste des connecteurs de Claude, avec MyClash](../../../assets/guide/37-claude-connected.png)

Dans une offre d'équipe ou d'entreprise, un propriétaire de l'organisation Claude ajoute d'abord l'adresse. Chaque
personne clique ensuite sur **Connect**.

Dans une conversation, le bouton **+** puis **Connectors** active ou désactive MyClash.

_Les noms des boutons de Claude peuvent changer : ils appartiennent à Anthropic._

## Quoi lui demander

**Combattant, arbitre ou instructeur**

- « Quand est mon prochain combat, et sur quelle lice ? »
- « Combien de combats ai-je gagnés cette année ? »
- « Quelles poules est-ce que j'arbitre samedi ? »
- « Qui mène le tournoi d'épée longue ? »

**Organisateur**

- « Quelles lices ont du retard ? »
- « Qui est sur la liste mais dans aucun tournoi ? »
- « Dans combien de temps les poules de sabre seront-elles finies ? »
- « Compare les clubs de cet événement. »

Claude voit ce que vous voyez, rien de plus. Les questions sur le déroulement d'un tournoi sont d'abord réservées aux
administrateurs. Dans la vue d'ensemble de l'événement, sous **Paramètres des questions**, **Qui peut utiliser les questions ?** les ouvre aux
arbitres de l'événement ou à ses combattants.

## Laisser Claude préparer un changement

Un **Administrateur** peut demander du travail, pas seulement des réponses :

- « Crée un événement de test le 14 mars à Lyon, avec trois lices. »
- « Ajoute ces douze personnes et inscris-les au tournoi d'épée longue. »
- « Fais des poules de 6, puis un tableau de 8. »
- « Affecte les arbitres. »

Claude ne change encore rien. Il écrit un **brouillon**, vous dit ce qui va changer, et demande. Vous répondez oui ou
non :

- **Oui** : MyClash vérifie tout une nouvelle fois, puis fait le changement.
- **Non** : le brouillon est jeté.

Vous avez dix minutes pour répondre. Après, demandez de nouveau, ou ouvrez **Assistant IA** dans le menu de
l'événement : le brouillon y attend aussi, et un autre administrateur peut le lire.

Pour remplacer l'arbitre d'un seul combat, le rôle **Éditeur** suffit. Les règles d'arbitrage s'appliquent comme
toujours : Claude ne peut pas faire arbitrer à quelqu'un son propre combat.

Lisez le résumé avant de dire oui. Claude peut mal vous comprendre, et c'est votre oui qui compte.

## Ce que Claude ne peut pas faire

- Marquer un combat, donner un carton, ou enregistrer un forfait.
- Démarrer, terminer ou archiver un événement ou un tournoi.
- Changer quoi que ce soit à un événement terminé.
- Pointer les arrivées, envoyer une notification, ou toucher à l'indemnisation des arbitres.
- Créer un lieu, ou changer le score et les pénalités d'un tournoi.

## Vie privée

- Ce que Claude lit pour vous part chez Anthropic, l'entreprise qui le fait tourner. Cela comprend les noms et les
  résultats d'autres personnes que vous pouvez voir.
- Claude ne reçoit jamais l'e-mail ni la date de naissance d'une autre personne.
- Si vous lui donnez un e-mail pour ajouter quelqu'un, cet e-mail part chez Anthropic. MyClash efface sa propre copie
  quand vous répondez, ou en deux jours au plus.

MyClash n'accepte que Claude, aucun autre assistant.

## Le déconnecter

Dans votre espace personnel sur MyClash, ouvrez **Sécurité**, puis **Applications connectées**, et cliquez sur
**Déconnecter**. Claude peut garder l'accès jusqu'à une heure.
