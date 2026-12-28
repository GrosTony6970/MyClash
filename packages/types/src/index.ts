/**
 * @myclash/types — public API
 */

export * from './admin-lockdown';
export * from './read-only-mode';
export * from './org-role';
export * from './branding';
export * from './bracket-bronze';
export * from './claim-link';
export * from './signup-refusal';
export * from './email-change-link';
export * from './compensation';
export * from './csv';
export * from './date';
// Types only: the root barrel ships to every page of every app, and the two readers beside these
// types are for the API and the ruleset screens (`@myclash/types/effective-rules`).
export type { EffectiveRules, EffectiveTfRules, RulesStart } from './effective-rules';
export * from './event-kind';
export * from './event-slug';
export * from './slug';
export * from './status-toggle';
export * from './final-ranking';
export { titleBout } from './title-bout';
export * from './html';
export * from './event-photos';
export * from './league-group-name';
export * from './league-ranking';
export * from './legal';
export * from './lice-placement';
export * from './match-clock';
export * from './match-status';
export * from './match-winner';
export * from './org-menu-profile';
export * from './oauth-consent';
export * from './connected-apps';
export * from './own-site-path';
export * from './password';
export * from './penalties';
export * from './pin-strength';
export * from './programme';
export * from './schedule-changes';
export * from './workshop-session-full';
// Types only: what the Apply of a people draft did, answered by the API (slice S6).
export type {
  DraftReport,
  DraftSkip,
  DraftSkipReason,
  ReportedPerson,
  ReportedPlace,
} from './draft-report';
// Types only: a draft's actions by name, answered by the API (MCP slice 4b, call U).
export type {
  EventSettingsField,
  FormatInfo,
  ReadableDraftAction,
  ReadableEventChange,
  ReadableMatch,
  ReadableMissing,
  ReadableName,
  ReadablePerson,
  ReadablePhase,
  ReadablePiste,
  ReadablePool,
  ReadableTournamentChange,
  ReadableUnknown,
  TournamentClear,
  TournamentSettingsField,
} from './readable-draft';
export type { ReadablePoolRound, ReadableRoundPool } from './readable-pool-round';
export type {
  ReadableAutoAssignDraft,
  ReadableCrewPlace,
  ReadableImpossibleDuty,
  ReadableLockDraft,
  ReadableNotTold,
  ReadablePlannedPlace,
  ReadablePoolCrewDraft,
  ReadableRefereeChange,
  ReadableRefereeDay,
  ReadableRefereeOff,
  ReadableRosterDraft,
  ReadableUnlockDraft,
} from './readable-referees';
export type {
  ReadableSavedTeam,
  ReadableTeamChange,
  ReadableTeamDeleteDraft,
  ReadableTeamDraft,
  ReadableTeamDrawDraft,
  ReadableTeamOutDraft,
  ReadableTeamRatingsDraft,
  ReadableTeamRule,
  ReadableTeamsDraft,
  ReportedTeam,
  ReportedTeamDraw,
} from './readable-teams';
export * from './persons';
export * from './platform-role';
export * from './removal-counts';
export * from './referee-availability';
export * from './referee-capacity';
export * from './workshop-instructor-busy';
export * from './workshop-texts';
export * from './round-code';
// Not `./side-key`: the root barrel ships to every page of every app, and only the API and the
// scoring pad call `sideKey` (`@myclash/types/side-key`).
// Types only: the rules-lock code (paths, refusal codes, the change lines) is for the API and the
// ruleset screens (`@myclash/types/rules-change`, `@myclash/types/forfeit-rules-change`).
export type {
  FormatPhase,
  RulesChange,
  RulesChangeCode,
  RulesChangeNotice,
  RulesChangePath,
  RulesClosedBy,
  RulesExpected,
} from './rules-change';
export type { ForfeitRulesChangePath, RulesChangeStored } from './forfeit-rules-change';
export * from './tournament-name';
export * from './scoring-config';
export * from './staff-role';
export * from './wrong-current-password';
export * from './hema-ratings-id-taken';
export * from './fightbook';
export * from './runtime-health';
export * from './series-plan';
