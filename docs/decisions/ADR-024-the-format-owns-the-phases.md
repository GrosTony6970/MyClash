# ADR-024 — The format owns the phases

**Date:** 2026-12-16
**Status:** Accepted

## Context

Marie creates a Tournament. Until S3 nothing said what it would run: the Pools page offered Pools,
the Bracket page offered single or double elimination, the Swiss page offered Swiss, and any of
them could be made at any time. Two organisers could make a Swiss phase and a bracket of a
Tournament meant for Pools only, and the screens showed every phase whether the Tournament would run
it or not.

The design (`docs/superpowers/archive/specs/2026-12-16-format-cards-design.md`; rulings 2, 3, 5, 16,
19, 63 to 66) gives a Tournament a format picked on one of six cards (or Custom), which pre-fills the
Pools and Bracket screens, hides what the Tournament does not use, and refuses a phase it does not
have.

## Decision

**The stored format says which phase types may exist.** `tournaments.format_json` (0313) holds the
start (`pools`, `swiss`, `pools-swiss`, `none`), the pool rounds, the ending (`none`,
`single_elim`, `double_elim`) and the sizes the pages start from. Null is Pools, then single
elimination: every Tournament a script, MCP or the assistant makes without one runs as before. A
card is a name for a common start, rounds and ending; it is never stored (`cardOf`).

**One pure module owns it** (`@myclash/types/tournament-format`, `format-cards.ts`): the phase types
a format runs (`phaseTypesOf`), what a screen shows (`formatUses`), the bracket it builds
(`bracketTypeOf`), the team rule (`teamFormatIssue`) and the save's rules (`formatIssues`). The API,
the screens and the database probe read it.

**The doors and two triggers keep the phases in step with it.** Every phase door refuses a phase the
format does not run before it writes (409 `phase_not_in_format`), after the kind's own refusal. A
save of the format that drops a phase that exists is refused (`format_drops_phase`, decision 19).
Migration 0322 grows the two 0313 triggers for the race: `phase_fits_entrant_kind` refuses such a
phase, holding the Tournament `FOR SHARE`, and `format_fits_phases` refuses such a format.
`format_phase_types` is the SQL twin of `phaseTypesOf`, pinned to it by a probe over every card.

**A bracket that has not started may still go** (ruling 66). The Format tab asks, deletes it through
the bracket's own door (which still refuses a scored bout), then saves. The save itself never deletes.

## Consequences

- A phase page shows the format's own phase: the Bracket page shows the format's type in words and
  has no picker; the sizes start from the format; "Seed from Swiss" follows a Swiss start.
- The menu, the per-phase grid, the venue rows and the phase pages' pickers hide a phase no format
  uses; the club's Event list answers `phaseUses` for the menu.
- An archive made before S3 restores: its format is widened to its phases, never narrowed.
- Changing single to double once a bracket bout started takes three steps (delete, change, generate):
  the bracket holds results the change would lose.
