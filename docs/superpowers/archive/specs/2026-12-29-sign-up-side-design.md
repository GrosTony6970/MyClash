# The sign-in pages: "Create account" looks like creating an account

Status: approved by the operator 2026-12-29, on a clickable mockup. Built 2026-12-29.

## The story

On the organizer's sign-in page the seal stood alone on the left. A click on "Create account" changed the fields and
nothing else: the same logo and the same words stayed beside them. The participant's page had the second fault too.

## What a person sees

1. **Organizer, "Sign in"**: the Live page, the scoring pad and a smaller seal. The two password pages show the same.
2. **Organizer, "Create account"**: a headline of its own, the three steps with the one in hand lit, and from step 2 a
   card of the organization that fills in as its name is typed.
3. **Participant, "Sign up"**: a headline of its own and three steps: the email, the mail, the fighter profile.
4. **Once the mail is sent**, its sentence takes the place of the form, with "Start again" for a wrong address.
5. **On a phone** the left half is hidden. A thin bar and "Step 1 of 3" above the form say the step.

## Decisions

| Question                        | Decision                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------- |
| What stands beside the logo     | Real screens (operator). Not chosen: a drawn timetable; a small seal with three promises      |
| What says "creating an account" | The steps and a live card (operator). Not chosen: the steps alone; a change in the form alone |
| Which pages                     | Both (operator)                                                                               |
| The glow behind the left half   | Kept (operator, who saw it beside a flat one): `DESIGN.md` names the exception                |
| Two steps or three              | Three: the mail is a step, so the form and the left half count alike                          |
| Google                          | Step 3 says that Google confirms the address: no mail is sent and no password is chosen       |
| The colour of the step in hand  | The strong ink. The accent is spent by the tab and the button                                 |
| The card and a screen reader    | Hidden from it: the card repeats the two fields, letter by letter                             |
| The headline between two steps  | Holds its place: with steps under it, the left half is laid out from the top                  |
| The language of the picture     | English in both languages, as on the participant's page                                       |

The sign-up requests, their validation and the API did not change.

## Where it lives

`AuthPanel` (`heroDetail`), `AuthSteps` and `AuthStepBar` in `@myclash/ui`; `apps/web-admin/app/login/SignupSide.tsx` and
`apps/web-admin/src/components/OrganizerHeroArt.tsx`; `apps/web-public/app/login/sign-up-side.tsx`. The browser story is
`tests/a11y/sign-up-side.spec.ts`.
