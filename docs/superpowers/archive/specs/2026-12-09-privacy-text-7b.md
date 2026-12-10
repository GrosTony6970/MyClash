# Privacy text for slice 7b (team rules, women): draft for the operator

Date: 2026-12-09. Status: **approved (ruling 1328) and published by task B7 on 2026-12-09**; the
text below is the draft as the operator approved it. Ruling 1265 says the privacy text
is corrected once, with slice 7b. This file held the new sentences, in English and in French, for
the operator to read and approve (Call 57). Until the approval nothing was published: the two pages
(`apps/web-marketing/src/pages/en/privacypolicy.astro`, `apps/web-marketing/src/pages/privacypolicy.astro`)
and the privacy version (`packages/types/src/legal.ts`, then `'2026-11-11'`) did not move. Task B7
then published the approved sentences word for word, bumped the version to the publishing day
(`'2026-12-09'`), and moved this file to `docs/superpowers/archive/specs/`.

## Approved by the operator

Date: 2026-12-09. Ruling: 1328. Approved as written: §4's legal basis is "Performance of a contract (the
organiser's)"; the three "Draft choice" marks are kept (the platform team in the birth-date row and in the §5 row;
"and again when the organiser refreshes the ratings" in §7.2).

B7 read this line. While it said "(empty)", B7 edited nothing and waited.

## Why the text changes

Today the policy says two things that are not true, and it is silent on what slices 7a and 7b add.

- **Untrue: "used for age and category eligibility"** (§2.1). No tournament reads a gender or a
  birth date for a rule. Today the gender feeds only the HEMA Ratings results file (plan context
  12).
- **Untrue: "Date of birth … Never public"** (§5). A Fighter may show her birth date on her public
  profile.
- **Missing: the women rule of 7b.** The organiser sets a gender on an entry, the Fighter sets one on
  her profile, and a team rule reads it (rulings 1224, 1318, 1319, 1326, 1327).
- **Missing: the rating 7a freezes** when a member is named on a team with a rating rule, and the
  organiser's "Accept as it is" (migration 0304, rulings 1220, 1223).

One new text, one new acceptance, for both (ruling 1265).

A short story, with invented people. Marc runs the Lyon Team Cup. His Team Longsword has the rule
"at least one woman on the seats". Zoé fights for Paris. Marc leaves "Not said" on her entry. Zoé
picks "Woman" on her MyClash profile. Her entry is linked to her account, so the rule reads her
profile, and Paris meets the rule. Nothing is copied onto her entry. Her public profile does not
show her gender unless she turns it on. Lina, a scorekeeper of the club, never sees Zoé's gender.

## How to read each change

Each change gives the section, the line of today's sentence (the English and the French page have
the same line numbers), today's sentence, the new sentence in English and in French, and why. A row
of a table is written "Data — Notes". B7 keeps the pages' markup (`<tr><td>`, `<strong>`, `<li>`).

The values are written as the screens show them (ruling 1325): EN "Woman", "Man", "Other", "Not
said"; FR « Femme », « Homme », « Autre », « Non précisé ». The stored values stay `woman`, `man`,
`other` and empty.

## 1. §2.1 Identity and profile, line 58: one row becomes two

Today:

| EN                                                                               | FR                                                                                                      |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Date of birth, gender category — Optional; used for age and category eligibility | Date de naissance, catégorie de genre — Facultatives ; servent à l'éligibilité par âge et par catégorie |

New, first row:

| EN                                                                                                                                                       | FR                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date of birth — Optional. The organisers of your events see it, and so does the MyClash platform team. Hidden on your public profile unless you show it. | Date de naissance — Facultative. Les organisateurs de vos événements la voient, ainsi que l'équipe de la plateforme MyClash. Masquée sur votre profil public, sauf si vous choisissez de l'afficher. |

New, second row:

| EN                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | FR                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gender ("Woman", "Man", "Other" or "Not said") — Optional. Set by the organiser on your entry for an event, or by you on your profile. A value an organiser sets never reaches your profile; the genders that profiles held before this version of the policy were cleared. Used to check a team rule such as "at least one woman on the seats", and carried by the results file an organiser may send to HEMA Ratings (the gender on your entry only). The organisers of your events see it, and so does the MyClash platform team; the platform's administrators may also set it on your profile. Hidden on your public profile unless you show it. When your entry for an event holds no gender and is linked to your account (you claimed it, or the organiser typed your account's email address on it), the check reads the gender on your profile; nothing is copied onto your entry. | Genre (« Femme », « Homme », « Autre » ou « Non précisé ») — Facultatif. Renseigné par l'organisateur sur votre inscription à un événement, ou par vous sur votre profil. Une valeur saisie par un organisateur n'atteint jamais votre profil ; les genres que portaient les profils avant cette version de la politique ont été effacés. Sert à vérifier une règle d'équipe comme « au moins une femme sur les places », et figure dans le fichier de résultats qu'un organisateur peut envoyer à HEMA Ratings (le genre de votre inscription seulement). Les organisateurs de vos événements le voient, ainsi que l'équipe de la plateforme MyClash ; les administrateurs de la plateforme peuvent aussi le renseigner sur votre profil. Masqué sur votre profil public, sauf si vous choisissez de l'afficher. Lorsque votre inscription à un événement ne porte aucun genre et qu'elle est liée à votre compte (vous l'avez revendiquée, ou l'organisateur y a saisi l'adresse email de votre compte), la vérification lit le genre de votre profil ; rien n'est copié sur votre inscription. |

Why:

- "used for age and category eligibility" is untrue (plan context 12): age is not built (ruling
  1218), and no tournament reads a gender.
- Who sees them: the members of the organising club who may read contact fields (editors and up),
  and platform staff (rulings 1259, 1267; `apps/api/src/common/auth/contact-fields.ts`). "The
  MyClash platform team" names the platform viewers, who read, and the platform administrators, who
  read and may also set the gender on a profile (plan review passes 3 and 4). **Draft choice:** the
  brief named only the organisers for the birth date; the platform team reads it too, so the
  first row names it. Strike it if you prefer the brief's words.
- A value an organiser sets never reaches the profile (ruling 1326). Migration 0305 clears every
  profile gender stored before 7b (ruling 1327).
- Hidden on the public profile by default (ruling 1318). A Fighter who already chose to show it
  keeps her choice.
- The entry's value first, else the profile's, only through a link to her account; nothing copied
  (ruling 1319). A link counts when she claimed the entry, or when the organiser typed her account's
  address and the save claimed it (ruling 199). An entry linked by name and Club alone never lends
  the profile's gender.
- The HEMA Ratings file reads the entry only (Call 59).

## 2. §2.2 Competition record, line 69

|       | EN                                                                                                                                                                                                                                                                                                                                     | FR                                                                                                                                                                                                                                                                                                                                                                                 |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Today | Registrations, pools, brackets, Swiss rounds, seeding, bouts fought, exchange-by-exchange scoring, penalties and cards received, forfeits, rankings, league standings and placements.                                                                                                                                                  | Inscriptions, poules, tableaux, rondes suisses, têtes de série, combats disputés, arbitrage échange par échange, pénalités et cartons reçus, forfaits, classements, classements de ligue et places finales.                                                                                                                                                                        |
| New   | Registrations, pools, brackets, Swiss rounds, seeding, bouts fought, exchange-by-exchange scoring, penalties and cards received, forfeits, rankings, league standings and placements; the HEMA Ratings rating taken when you are named on a team whose tournament has a rating rule, and an organiser's acceptance of a team as it is. | Inscriptions, poules, tableaux, rondes suisses, têtes de série, combats disputés, arbitrage échange par échange, pénalités et cartons reçus, forfaits, classements, classements de ligue et places finales ; la note HEMA Ratings prise quand vous êtes nommé dans une équipe dont le tournoi a une règle de note, et l'acceptation par un organisateur d'une équipe telle quelle. |

Why: slice 7a stores both (migration 0304: `team_member_ratings`, `team_rule_exceptions`; rulings
1220, 1223). No sentence of the policy names them today.

## 3. §4 Why we hold this data, lines 139-153: a new row after line 143

|     | Purpose                                                                                                            | Legal basis                                      |
| --- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| EN  | Checking the team rules an organiser sets (size, Reserves, Clubs, ratings, women on the seats)                     | Performance of a contract (the organiser's)      |
| FR  | Vérifier les règles d'équipe fixées par un organisateur (taille, remplaçants, clubs, notes, femmes sur les places) | Exécution d'un contrat (celui de l'organisateur) |

Why: a new purpose needs its own row and legal basis. **For the operator to confirm:** the legal
basis. The draft uses the basis of the row above it ("Running the competition"). The other choice
is "Legitimate interest (the organiser's)".

## 4. §5 What is public, and what never is, line 171: one row becomes two

|            | EN                                                                                                                                               | FR                                                                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Today      | Date of birth, notes, technical data — Never public                                                                                              | Date de naissance, notes, données techniques — Jamais publiques                                                                                                                           |
| New, row 1 | Date of birth, gender — Hidden on your public profile unless you show them; the organisers of your events and the MyClash platform team see them | Date de naissance, genre — Masqués sur votre profil public, sauf si vous choisissez de les afficher ; les organisateurs de vos événements et l'équipe de la plateforme MyClash les voient |
| New, row 2 | Notes, technical data — Never public                                                                                                             | Notes, données techniques — Jamais publiques                                                                                                                                              |

Why: "Date of birth … Never public" is untrue: the Fighter may show her birth date (the profile's
visibility settings). Gender joins it, hidden by default (ruling 1318). **Draft choice:** the brief
named only the organisers; the platform team is added to match §2.1.

## 5. §6.1 What happens when you delete your account, line 197: one item gains a word, one item is new

|                     | EN                                                                                     | FR                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Today               | your profile details — email, date of birth, photo, links, notes — are erased;         | les éléments de votre profil — email, date de naissance, photo, liens, notes — sont effacés ;        |
| New, line 197       | your profile details — email, date of birth, gender, photo, links, notes — are erased; | les éléments de votre profil — email, date de naissance, genre, photo, liens, notes — sont effacés ; |
| New, after line 197 | the ratings taken when you were named on a team are deleted;                           | les notes HEMA Ratings prises quand vous avez été nommé dans une équipe sont supprimées ;            |

Why: erasure already nulls the gender on the profile and on every entry it reaches
(`apps/api/src/modules/privacy/erasure-redaction.ts:31`, `:57`), and both erasure doors delete the
frozen team ratings (`apps/api/src/modules/privacy/erasure-person-rows.ts`, Call 31). The list did
not say so. The French says « notes HEMA Ratings »: « notes » alone would read as the organiser's
notes.

## 6. §7.2 HEMA Ratings, line 236: the first sentence grows

|       | EN                                                                                                                                                                                                             | FR                                                                                                                                                                                                                                                 |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Today | MyClash reads public ratings from hemaratings.com to enrich fighter profiles.                                                                                                                                  | MyClash lit les classements publics de hemaratings.com pour enrichir les profils de combattants.                                                                                                                                                   |
| New   | MyClash reads public ratings from hemaratings.com to enrich fighter profiles, and to check a team's rating rule: on the day a member is named on the team, and again when the organiser refreshes the ratings. | MyClash lit les classements publics de hemaratings.com pour enrichir les profils de combattants, et pour vérifier la règle de note d'une équipe : le jour où un membre est nommé dans l'équipe, et à nouveau quand l'organisateur relit les notes. |

The rest of the paragraph stays. Why: slice 7a reads the rating when a member is named (ruling 1223)
and again at "Refresh ratings" (FR « Relire les notes », task T8). **Draft choice:** the brief named
only the day a member is named; "Refresh ratings" reads it too, so the sentence names both.

## 7. §2.8 What we never collect, lines 87-88: no change

The sentence stays. "Woman", "Man", "Other" and "Not said" are not special-category data under
Article 9 GDPR: the article names health, ethnic origin, opinions, beliefs, union membership,
genetic and biometric data, sex life and sexual orientation, not gender. "Other" may let a reader
guess more about a person than two values would. Question Q1 of 7b asked whether to keep it; you
kept it (ruling 1322). The protections are the same for every value: optional, hidden from the
public unless the Fighter shows it, and read only by the organisers and the platform team.

## 8. The date lines, line 11: B7's

EN `updated={"Last updated: 11 November 2026"}` and FR `updated={"Dernière mise à jour : 11 novembre
2026"}` take the publishing day, on the day B7 runs: EN "Last updated: D Month YYYY", FR "Dernière
mise à jour : D mois YYYY" (« 1er » for the first of the month). The privacy version in
`packages/types/src/legal.ts:118` takes the same day, as an ISO date. The terms version does not
move.

## 9. What an account sees after B7

Every signed-in account whose last privacy acceptance is older than the new version sees a banner
at the top of the public site and of the organiser site. The scoring tablet (web-staff) shows
nothing: the pad never asks. The words exist already (`legal.banner.*`,
`packages/i18n/src/messages/en/legal.ts:15-21` and `packages/i18n/src/messages/fr/legal.ts:18-24`);
B7 adds no word.

| Key                        | EN                                                                  | FR                                                                                        |
| -------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `legal.banner.title`       | Our terms have been updated                                         | Nos conditions ont été mises à jour                                                       |
| `legal.banner.body`        | Please review and accept the current version to keep using MyClash. | Merci de consulter et d’accepter la version en vigueur pour continuer à utiliser MyClash. |
| `legal.privacy` (the link) | Privacy Policy                                                      | Politique de confidentialité                                                              |
| `legal.banner.review`      | Review and accept                                                   | Consulter et accepter                                                                     |
| `legal.banner.accepting`   | Saving…                                                             | Enregistrement…                                                                           |
| `legal.banner.dismiss`     | Later                                                               | Plus tard                                                                                 |

"Later" hides the banner until the next page load. The account is not locked out (§12 of the
policy). A new account accepts the new version when it signs up. The old acceptance stays on record,
and the new one is added beside it.

## 10. Approval

Write the date and the ruling on the line "Approved by the operator" at the top. Change any sentence
above first, if you want: B7 publishes the sentences as they stand on the day of the approval.
