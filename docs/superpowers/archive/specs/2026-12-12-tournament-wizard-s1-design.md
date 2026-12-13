# The short Tournament wizard (S1)

Status: built (2026-12-12 and 13). `docs/ARCHITECTURE.md` §5.2a says what the code does now.

## Why

Marie creates a Tournament. The wizard walked her through four screens. Two of them, the pad's
buttons and three ruleset numbers, she almost never changed. Each screen was also a second copy of a
settings tab, and the copies had drifted: the colour could be set only in the wizard, the venue she
picked on the last screen was lost when she pressed Finish, and "Cancel" kept a draft without a word.

S1 is the first of four slices (S2 several pool rounds, S3 format cards, S4 the programme and the
finish). Each has its own design round; S1 does not depend on them.

## What the operator decided (2026-12-07, one on 2026-12-12)

1. **Short.** The wizard asks only for what makes this Tournament different; the settings hold the
   rest.
2. **Three steps:** Tournament, Format, Match rules. The last button opens the settings.
3. **The settings tabs are cut the same way:** Tournament, Format, Match rules, Scoring pad, Ruleset
   values, Auto-lock, Recap. "Team rules" keeps its own tab after Match rules, for a team Tournament
   only (2026-12-12).
4. **The ruleset is the first field of step 3 and applies at once.** If a field below was changed, it
   asks first.
5. **A new Tournament follows the Event's penalty list.** Nothing is pre-picked; the help line says
   which list applies.
6. **A team bout is picked on three cards:** Relay, Survivor, Series of duels. Each shows only its own
   settings.
7. **Cancel asks:** "Delete this draft" or "Keep it for later".
8. **"Resume setup" shows only on a draft the wizard started.**
9. **The logo is on the Tournament tab.**

## Design calls

- Each step and its tab are one shared form. A second copy is what had drifted.
- The team bout card is derived from the stored format, never stored. A card writes only the fields it
  hides; a field that stays on screen shows its refusal. So a mix the cards cannot make, stored
  through the API, still shows why it is refused and how to leave it.
- The duels of each phase stay one block under their card, not rows of the per-phase table: the length
  hint, the HEMA Ratings line and the seats warning belong to them.
- The Rounds row hides only on a team Tournament, and only while every phase is one round. An
  individual Tournament never reads a team rule it may hold.
- The choice cards live in web-admin, not in `@myclash/ui`: that package's root ships to every app.
- A ruleset move freezes the version it pins, as a create does. The freeze runs after the write, so a
  failure is reported, not thrown: an error over a saved Tournament would have the caller send it
  again.
- The forfeit rules stay out of the wizard.

## Faults found and fixed on the way

- "Resume setup" guessed the step from JSON blobs the server writes itself; the list never passed the
  recorded step.
- Every create recorded a wizard step, so a script's Tournament offered "Resume setup".
- A failed read of the venues showed empty picks and a live Save, which erased the stored ones.
- A draft that could not be read showed an empty step 1, and Next cleared its weapon, colour and caps.
- A hyphen could not be typed at the end of the link name.
- An Event archive made before migration `0310` carries a step its restore would have been refused for.
