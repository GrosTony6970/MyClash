// Components
export { Button } from './components/Button';
export type { ButtonProps, ButtonVariant, ButtonSize } from './components/Button';

export { Card } from './components/Card';
export type { CardProps } from './components/Card';

export { Pill } from './components/Pill';
export type { PillProps, PillVariant } from './components/Pill';

export { GoogleIcon } from './components/GoogleIcon';
export type { GoogleIconProps } from './components/GoogleIcon';
export { useGoogleSignInOn } from './hooks/useGoogleSignInOn';

export {
  AuthPanel,
  AuthField,
  AuthDivider,
  AuthNotice,
  AuthAltLink,
  authFieldClass,
  authTabClass,
  authNoticeClass,
  authAltLinkClass,
} from './components/AuthPanel';
export type {
  AuthPanelProps,
  AuthPanelTab,
  AuthFieldProps,
  AuthDividerProps,
  AuthNoticeProps,
  AuthNoticeTone,
  AuthAltLinkProps,
} from './components/AuthPanel';
export { AuthSteps, AuthStepBar } from './components/AuthSteps';
export type { AuthStep, AuthStepsProps, AuthStepBarProps } from './components/AuthSteps';

export type { Translator, TranslatorValues } from './types/translator';
export { NavIcon, NAV_ICON_NAMES, NAV_ICON_GLYPHS } from './components/NavIcon';
export type { NavIconProps, NavIconName } from './components/NavIcon';

export { Spinner } from './components/Spinner';
export type { SpinnerProps } from './components/Spinner';

export { Switch } from './components/Switch';
export type { SwitchProps } from './components/Switch';

export { Avatar } from './components/Avatar';
export type { AvatarProps } from './components/Avatar';

export { RatingHistoryChart } from './components/RatingHistoryChart';
export type { RatingHistoryChartProps, RatingHistoryPoint } from './components/RatingHistoryChart';

export { EmptyState } from './components/EmptyState';
export type { EmptyStateProps } from './components/EmptyState';

export { BracketView } from './components/BracketView';
export { refereeRowKey } from './components/bracket/referee-row-key';
export type {
  BracketViewProps,
  BracketSlotData,
  BracketConfig,
  PodiumData,
} from './components/BracketView';
export { MedalPodium } from './components/bracket/MedalPodium';
export type { MedalPodiumProps } from './components/bracket/MedalPodium';
export { computeFinalRanking, rankingBracketShape } from './components/bracket/final-ranking';
export type {
  RankingSlot,
  PoolEntry,
  FinalRankingEntry,
  FinalRankingResultKind,
} from './components/bracket/final-ranking';

export { TournamentColorDot } from './components/TournamentColorDot';
export type { TournamentColorDotProps } from './components/TournamentColorDot';
export { TeamChip } from './components/team-chip';

export { SkillBadge } from './components/SkillBadge';
export type { SkillBadgeProps } from './components/SkillBadge';

export { EventKindBadge } from './components/EventKindBadge';
export type { EventKindBadgeProps } from './components/EventKindBadge';

export { TVScoreboard } from './components/TVScoreboard';
export type { TVScoreboardProps } from './components/TVScoreboard';
// The duel pill of every live surface (slice 6 plan, call 44); the TV draws it. Its words are the
// pad's round chip's too.
export { DuelPill, duelPillWords } from './components/DuelPill';
export type { DuelPillProps } from './components/DuelPill';

export { MatchTimeline } from './components/MatchTimeline';
export type { MatchTimelineProps, MatchTimelineScale } from './components/MatchTimeline';
// The protest's hand: the history's row and the pad's protest button draw the same one.
export { HandMark } from './components/hand-mark';

export { BoutFlowChart } from './components/BoutFlowChart';
export type { BoutFlowChartProps, BoutFlowScale } from './components/BoutFlowChart';

export { LiceWaitingDisplay } from './components/LiceWaitingDisplay';
export type {
  LiceWaitingDisplayProps,
  LiceWaitingDisplayNextMatch,
} from './components/LiceWaitingDisplay';

// ── Tournament Manual admin components (Phase 1 of the frontend overhaul) ──

export { FoilMark } from './components/FoilMark';
export type { FoilMarkProps } from './components/FoilMark';

export { AdminPageHeader } from './components/AdminPageHeader';
export type { AdminPageHeaderProps } from './components/AdminPageHeader';

export { MetricCard } from './components/MetricCard';
export type { MetricCardProps } from './components/MetricCard';

export { StatsGrid } from './components/StatsGrid';
export type { StatsGridProps } from './components/StatsGrid';

export { TargetHits, type TargetHitsRow } from './components/TargetHits';
export { PointValueBar } from './components/PointValueBar';
export type { PointValueBarProps } from './components/PointValueBar';

export { DataTable, DataTableHead, DataTableRow, DataTableCell } from './components/DataTable';
export type { DataTableProps, DataTableRowProps, DataTableCellProps } from './components/DataTable';

export { StatusBadge } from './components/StatusBadge';
export type { StatusBadgeProps, StatusBadgeVariant } from './components/StatusBadge';

export { CollapsibleSection } from './components/CollapsibleSection';

export { FormField } from './components/FormField';
export type { FormFieldProps } from './components/FormField';
export { PasswordChecklist } from './components/PasswordChecklist';
export type { PasswordChecklistProps } from './components/PasswordChecklist';

export { HelpTooltip } from './components/HelpTooltip';
export type { HelpTooltipProps } from './components/HelpTooltip';

export { StatusHelp } from './components/StatusHelp';
export type { StatusHelpProps } from './components/StatusHelp';
export { hasStatusHelp, statusHelpKeys, statusesWithHelp } from './utils/status-help';
export type { StatusHelpDomain, StatusHelpKeys } from './utils/status-help';

// ── Phase 2: dialogs + toasts + focus trap ────────────────────────────────

export { ConfirmDialog } from './components/ConfirmDialog';
export type { ConfirmDialogProps } from './components/ConfirmDialog';
export { AccentScope } from './components/accent-scope';
export { Modal } from './components/Modal';
export type { ModalProps, ModalSize } from './components/Modal';

export { useConfirm } from './components/useConfirm';
export type { ConfirmOptions } from './components/useConfirm';

export { PromptDialog, usePrompt } from './components/PromptDialog';
export type { PromptDialogProps, PromptOptions } from './components/PromptDialog';

export { AiKeysManager } from './components/AiKeysManager';
export type { AiKeysManagerProps } from './components/AiKeysManager';
export { AiKeyFormDialog } from './components/AiKeyFormDialog';
export type {
  AiKeyFormDialogProps,
  AiKeyFormValues,
  AiKeyFormInitial,
  AiKeyModelOption,
  AiKeyProvider,
} from './components/AiKeyFormDialog';

export { ToastProvider, useToast } from './components/Toast';
export type { ToastVariant } from './components/Toast';

export { useFocusTrap } from './hooks/useFocusTrap';
export { useLeaveGuard } from './hooks/useLeaveGuard';
export { useDialogLayer } from './hooks/useDialogLayer';
export { leaveTarget } from './utils/leave-target';
export type { LinkAttributes, LinkClick } from './utils/leave-target';
export { nameOrUnknown } from './utils/name-or-unknown';
export { isKnownStatus, statusLabel, statusLabelKey } from './utils/status-label';
export { STANDINGS_COLUMN_KEYS, standingsColumnLabel } from './utils/standings-column-label';
export { CutLineRow } from './components/CutLineRow';
export type { CutLineRowProps } from './components/CutLineRow';
export { cutLineLabelKey, cutMarks, lineIndex, linesAt } from './utils/standings-cut';
export type { CutMarks } from './utils/standings-cut';
export type {
  EventStatus,
  OrgMemberRole,
  RegistrationStatus,
  StatusLabelDomain,
  StatusOf,
} from './utils/status-label';
export type { UnknownNameKind } from './utils/name-or-unknown';

// ── Phase 4: bulk actions ─────────────────────────────────────────────────

export { useSelection } from './hooks/useSelection';
export type { UseSelectionResult } from './hooks/useSelection';

export { BulkActionBar } from './components/BulkActionBar';
export type { BulkActionBarProps } from './components/BulkActionBar';

export { NameButton, nameActionClass, type NameButtonProps } from './components/NameButton';
export { RowActionButton, rowActionClasses } from './components/RowActionButton';
export type { RowActionButtonProps, RowActionVariant } from './components/RowActionButton';

// ── Sortable headers + live fuzzy search (Phase 5 — admin list pages) ─────

export { SortableHeader, sortRows, nextSortState } from './components/SortableHeader';
export type { SortableHeaderProps } from './components/SortableHeader';

export { useSortableList } from './hooks/useSortableList';

export { fuzzyMatch, normalizeForSearch } from './utils/fuzzy-match';

export { CountryCombobox } from './components/CountryCombobox';
export type { CountryComboboxProps } from './components/CountryCombobox';

export { ClubCombobox } from './components/ClubCombobox';
export type { ClubComboboxProps, ClubOption, ClubValue } from './components/ClubCombobox';

export { SegmentedTabs } from './components/SegmentedTabs';
export type { SegmentedTabsProps, SegmentedTab } from './components/SegmentedTabs';

export { Skeleton } from './components/Skeleton';
export type { SkeletonProps } from './components/Skeleton';

export { formatCountryName } from './lib/countries';
export type { CountryOption } from './lib/countries';

export {
  accentClassFor,
  accentInkClassFor,
  asColorToken,
  tintBgClassFor,
  tintBorderClassFor,
  tintTextClassFor,
} from './utils/color-token';
export type { ColorToken } from './utils/color-token';

export {
  sideStyle,
  styleForToken,
  inkOnHex,
  legibleOn,
  outlineInkOn,
  sideColorsFor,
  sideColorsForTokens,
} from './utils/side-color';
export type { SideColorToken, SideColorStyle } from './utils/side-color';

export { formatMatchClock } from './utils/format-match-clock';
export { blowCount, blowValueColumns } from './utils/blow-value-columns';
export type {
  AfterblowRule,
  BlowColumn,
  BlowKind,
  BlowValueCounts,
} from './utils/blow-value-columns';

// ── Unified match timeline (exchanges + cards, one contiguous numbering) ──
// Shared by the scoring pad, the corrections drawer, the TV display and the
// public match page so their `#N` always agree.

export {
  buildUnifiedTimeline,
  ascendingWithNumbers,
  orderedWithNumbers,
  exchangeOptionLabel,
  NO_EXCHANGE_REASONS,
  NO_EXCHANGE_REASON_KEYS,
} from './utils/exchange-timeline';
export { hitTargets } from './utils/hit-targets';
export { isRowOfSide, isOwnSide } from './utils/row-side';
export type {
  UnifiedEvent,
  BuildTimelineArgs,
  NoExchangeReasonId,
} from './utils/exchange-timeline';

export type { ClockEvent } from './types/match-events';

export { isWonVenue, venuesWonInRound } from './utils/venues-won';
export { buildBoutFlow, roundEndReason } from './utils/bout-flow';
export type {
  BoutFlowSeries,
  BoutFlowPoint,
  BoutFlowPause,
  BoutFlowClockEvent,
  BuildBoutFlowArgs,
} from './utils/bout-flow';

export { exchangeDeltaLabel, afterblowDefenderLabel } from './utils/exchange-delta-label';
export {
  boutName,
  roundLabel,
  roundColumnLabel,
  roundGroupName,
  type BoutNameParts,
  type RoundTranslator,
} from './utils/round-label';

export type { ExchangeRow, ExchangeType, PenaltyCard } from './types/match-events';

export {
  statusPillTone,
  tournamentStatusSemantic,
  matchStatusSemantic,
  workshopStatusSemantic,
  reviewStatusSemantic,
  phaseVisibilitySemantic,
  clockStatusSemantic,
  rulesetSemantic,
} from './utils/status-pill';
export { statusPillClass } from './utils/status-pill';
export type {
  StatusSemantic,
  StatusSurface,
  StatusPillTone,
  StatusPillSize,
  StatusPillShape,
} from './utils/status-pill';

export { useNextMatch } from './hooks/useNextMatch';
export type { NextMatchInfo } from './hooks/useNextMatch';
export { useAdjacentMatches } from './hooks/useAdjacentMatches';

export { useLiveMatch } from './hooks/useLiveMatch';
export { readLiveMatch } from './hooks/live-match-read';
export { boutIsOver } from './utils/bout-is-over';
export { liveProtestsOf, protestAtLimit, protestChipText } from './utils/protest-chip';
export { useLoginKeepAlive } from './hooks/useLoginKeepAlive';
export { useWakeLock } from './hooks/useWakeLock';
export { useDisplayMirror } from './hooks/useDisplayMirror';
export { useFullscreen } from './hooks/useFullscreen';
export type {
  DisplayMatch,
  MatchStatus,
  Penalty,
  MatchProtest,
  MatchScoreCorrection,
  ClockSnapshot,
  UseLiveMatchResult,
} from './hooks/useLiveMatch';

export { LegalFooter } from './components/LegalFooter';
export type { LegalFooterProps, LegalFooterLink } from './components/LegalFooter';
export { LegalUpdateBanner } from './components/LegalUpdateBanner';
export type { LegalUpdateBannerProps } from './components/LegalUpdateBanner';
export { InstallAppButton } from './components/InstallAppButton';
export type { InstallAppButtonProps } from './components/InstallAppButton';
export { InstallOfferCapture } from './components/InstallOfferCapture';

// ── Runtime feature-flags consumed by every app (banner + realtime) ──────

export { MaintenanceBanner } from './components/MaintenanceBanner';
export { SimulatedTimeBadge } from './components/SimulatedTimeBadge';
export {
  useRuntimeFlags,
  getRuntimeFlagsCached,
  refreshRuntimeFlags,
} from './hooks/useRuntimeFlags';
export {
  deriveFreshness,
  fallbackPollMs,
  isFreshnessAlarming,
  livePollMs,
  shouldStartFallbackPoll,
  IDLE_POLL_MS,
  LIVE_POLL_MS,
} from './hooks/realtime-freshness';
// A burst of realtime signals as one read: `useLiveMatch` and the public bout page.
export { createCoalescer, type Coalescer } from './hooks/coalesce';
export type {
  FallbackPollInput,
  Freshness,
  FreshnessInput,
  FreshnessKind,
  LivePollInput,
} from './hooks/realtime-freshness';
export { FreshnessChip } from './components/FreshnessChip';
export type { FreshnessChipProps } from './components/FreshnessChip';
export { CsvExportMenu, downloadServerCsv } from './components/CsvExportMenu';
export type { CsvExportMenuProps } from './components/CsvExportMenu';
export { useNow, useClock, useClientClock, useSecondsClock, useNowSeconds } from './hooks/useNow';
export type { ClockState } from './hooks/useNow';
export {
  simulatedNowMs,
  isTimeSimulationActive,
  isTimeSimulationFrozen,
} from './hooks/time-simulation';

// ── Motion: what moved since the last paint (DESIGN.md, "Layout and motion") ──
export { useArrivals, useGlide, useLinger } from './motion/hooks';
export { tabArrows } from './components/tab-arrows';
export { wantsLessMotion } from './motion/less-motion';
export { ScoreNumeral } from './motion/ScoreNumeral';
