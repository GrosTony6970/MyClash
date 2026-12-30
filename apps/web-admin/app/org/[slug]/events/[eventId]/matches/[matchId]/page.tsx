'use client';

/**
 * Match detail + exchange editor — T-705
 * Route: /org/[slug]/events/[eventId]/matches/[matchId]
 *
 * AC:
 *   ✓ Void exchange requires reason
 *   ✓ Audit log shows who, when, what, why
 *   ✓ Reverting a void restores the exchange
 *
 * The audit section was inert for a long time: it called a top-level audit-log
 * route that never existed, and swallowed the failure with `if (res.ok)`, so a
 * permanent outage rendered as "no activity yet". It now reads the
 * organiser-scoped `matches/:id/audit-log` and reports a real error.
 */

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { EventCrumb, OrgCrumb } from '@/components/Crumbs';
import {
  Button,
  DuelPill,
  hitTargets,
  Modal,
  sideColorsFor,
  useConfirm,
  useToast,
  NO_EXCHANGE_REASON_KEYS,
} from '@myclash/ui';
import {
  boutPlanOf,
  runsRounds,
  type MatchFormatConfig,
  type TournamentScoringConfig,
} from '@myclash/types';
import { liveBoardOf } from '@myclash/types/screen-board';
import { FORFEIT_REASONS, OVERRIDE_REASONS, isOverrideReason } from '@myclash/rulesets';
import { localeToBcp47 } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { PayloadCell, type PayloadLabel } from '../../../../../../../src/components/PayloadCell';
import { apiRequest, failureMessage, isApiForbidden, type ApiResult } from '@myclash/api-client';
import { correctionFailureMessage } from '@/lib/correction-refusal';
import { getPublicApiUrl } from '@/lib/api-url';
import { sideKey } from '@myclash/types/side-key';
import { ReadFailed } from '@/components/ReadFailed';
import { useEventStatus } from '../../_hooks/useEventStatus';
import { voidConfirmCopy, type ForfeitCascade } from './void-confirm-copy';
import { ScoreCorrections } from './ScoreCorrections';
import { UncompleteDialog, UncompleteHint } from './UncompleteConfirm';
import { phaseCrumb, type PhaseType } from './phase-crumb';
import { useForfeitAsks } from './useForfeitAsks';
import { forfeitQuestion } from '@myclash/types/forfeit-rules';
import { FORFEIT_REASON_LABEL_KEY as REASON_LABEL_KEY } from '@/lib/forfeit-reason-label';
import { forfeitingSide, type BoutSideColumns } from './forfeiting-side';
import { forfeitConfirm } from './forfeit-confirm';
import { FighterNotHere } from '@/components/FighterNotHere';

/** While the bout is not over, the page reads it again this often: a hit of the pad shows (UX U15). */
const BOUT_REREAD_MS = 10_000;

/**
 * The one live forfeit-or-override on a match (`match_forfeits` allows no second), or, with none,
 * the last forfeit a reserve closed (`replaced_at`, ruling 1215).
 */
interface ActiveForfeit {
  id: string;
  /** A reserve took the Fighter's place: no live record of the bout, and its void leaves it alone. */
  replaced_at?: string | null;
  reason: string;
  forfeiting_score: number | null;
  opponent_score: number | null;
  /** 'draw': the bout counted as a draw, 0-0 with no winner (ruling 104 says so on the panel). */
  score_policy: string;
  note: string | null;
  /** Set when a withdrawal recorded on another bout closed this one. */
  parent_forfeit_id: string | null;
  auto_created: boolean;
  /**
   * Computed server-side, and NOT derivable here: the row says a parent exists,
   * never whether it still stands, and nothing on it counts the children a void
   * would carry down. Optional so a response from an older deploy degrades to
   * the copy that is true of every record instead of throwing.
   */
  cascade?: ForfeitCascade | null;
}

// ── Types ─────────────────────────────────────────────────────────────────────

/**
 * A hit as `GET matches/:id/exchanges` hands it: the database's column names,
 * plus the `occurredAt` alias the pad's timeline reads. Typed in camelCase, this
 * page once showed every hit as "? +0" (page.wire-shape.test.tsx).
 */
interface Exchange {
  id: string;
  sequence: number;
  type: string;
  occurredAt: string;
  first_striker_color: string | null;
  first_strike_value: number | null;
  first_strike_target?: string | null;
  afterblow_target?: string | null;
  no_exchange_reason: string | null;
  red_score_delta: number;
  blue_score_delta: number;
  voided: boolean;
  voided_reason: string | null;
}

/**
 * The bout's row as `GET matches/:id` hands it: the database's column names.
 * It carries no fighter name; those come from the summary. A side is a Fighter's Registration or
 * a team (`BoutSideColumns`).
 */
interface Match extends BoutSideColumns {
  id: string;
  match_number_label?: string | null;
  status: string;
  red_score?: number;
  blue_score?: number;
  locked_at?: string | null;
  /** "Start without orders" pressed (ruling 1257); kept after a later pair and a reset. */
  orders_skipped_at?: string | null;
}

/**
 * Header-only data fetched from /matches/:id/summary. The endpoint
 * resolves the canonical roundCode (LSW-B-R16-M1) via the shared
 * buildRoundCode helper, plus the fighter names already joined to
 * the registration / persons rows, so the page header can read
 * "Alice Smith vs Bob Jones" / "LSW-B-R16-M1" without any UUID.
 */
interface MatchSummary {
  matchLabel: string;
  roundCode: string;
  status: string;
  poolName: string;
  redName: string;
  redClub: string | null;
  blueName: string;
  blueClub: string | null;
  weapon: string;
  tournamentId: string;
  tournamentName: string;
  /** The organiser's configured side colours for this tournament. */
  scoringConfig: TournamentScoringConfig | null;
  phaseType: PhaseType | null;
  /** The bout's own copy of the match format: the plan reads its duels (call 30, correction 24). */
  matchFormat: MatchFormatConfig | null;
  // Best-of-N round state (bestOf = 1 for single-round matches).
  bestOf?: number;
  currentRound?: number;
  redRoundWins?: number;
  blueRoundWins?: number;
}

interface AuditEntry {
  id: string;
  actorUserId: string | null;
  /**
   * Human-readable name resolved server-side. Name only on this surface —
   * the organiser-scoped endpoint deliberately never returns a reviewer's email.
   */
  actorDisplayName?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  entityLabel?: string | null;
  payloadJson: unknown;
  /** RFC 6901 JSON Pointer into payloadJson → label for the id at that spot. */
  payloadLabels?: Record<string, PayloadLabel>;
  createdAt: string;
}

interface PendingReviewResponse {
  pendingReview?: boolean;
  status?: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

type Translator = (key: string, values?: Record<string, string | number>) => string;

/** A no-exchange reason in the pad's own words (`NO_EXCHANGE_REASON_KEYS`), never raw. */
function noExchangeReasonWord(reason: string, t: Translator): string {
  const key = (NO_EXCHANGE_REASON_KEYS as Record<string, string | undefined>)[reason];
  return key ? t(key) : reason;
}

function exchangeLabel(ex: Exchange, t: Translator): string {
  const color =
    ex.first_striker_color === 'red'
      ? t('organizer.matchDetail.red')
      : ex.first_striker_color === 'blue'
        ? t('organizer.matchDetail.blue')
        : '?';
  const target = hitTargets(ex);
  switch (ex.type) {
    case 'clean': {
      const hit = { color, value: ex.first_strike_value ?? 0 };
      return target
        ? t('organizer.matchDetail.exCleanTarget', { ...hit, target })
        : t('organizer.matchDetail.exClean', hit);
    }
    case 'afterblow': {
      // Show the NETTED score impact (0 for the defender in deductive mode), not
      // the raw button values — the raw afterblow stays in the data + exports.
      const strikerDelta =
        ex.first_striker_color === 'red' ? ex.red_score_delta : ex.blue_score_delta;
      const defenderDelta =
        ex.first_striker_color === 'red' ? ex.blue_score_delta : ex.red_score_delta;
      const points = { color, striker: strikerDelta, defender: defenderDelta };
      return target
        ? t('organizer.matchDetail.exAfterblowTarget', { ...points, target })
        : t('organizer.matchDetail.exAfterblow', points);
    }
    case 'double':
      return t('organizer.matchDetail.exDouble');
    case 'no_exchange':
      return ex.no_exchange_reason
        ? t('organizer.matchDetail.exNoExchangeWithReason', {
            reason: noExchangeReasonWord(ex.no_exchange_reason, t),
          })
        : t('organizer.matchDetail.exNoExchange');
    default:
      return ex.type;
  }
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function MatchDetailPage() {
  const params = useParams<{
    slug: string;
    eventId: string;
    matchId: string;
  }>();
  const { slug, eventId, matchId } = params;
  const apiUrl = getPublicApiUrl();
  const { isReadOnly } = useEventStatus(eventId);
  const { t, locale } = useI18n();
  const toast = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopening, setReopening] = useState(false);

  const [match, setMatch] = useState<Match | null>(null);
  // Canonical header data — roundCode (LSW-B-R16-M1) + fighter names
  // come from /matches/:id/summary so we never have to show a raw
  // UUID or the legacy match_number_label as the page title.
  const [summary, setSummary] = useState<MatchSummary | null>(null);
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);
  const [auditError, setAuditError] = useState<string | null>(null);
  // What the last read did not bring, each said where it would stand: 0–0, "no exchanges" and a
  // free forfeit form are true only of a bout that was read.
  const [boutError, setBoutError] = useState<string | null>(null);
  const [exchangesError, setExchangesError] = useState<string | null>(null);
  const [forfeitError, setForfeitError] = useState<string | null>(null);
  // The forfeit record is an editor's to read: anybody below may record none, so nothing of it shows.
  const [forfeitClosed, setForfeitClosed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const reread = () => setRefreshKey((k) => k + 1);
  // The next read is the page's own, on its clock: when it fails, what is on screen stays.
  const quietRead = useRef(false);
  const boutOn = match !== null && match.status !== 'completed' && match.status !== 'voided';
  useEffect(() => {
    if (!boutOn) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      quietRead.current = true;
      setRefreshKey((k) => k + 1);
    }, BOUT_REREAD_MS);
    return () => clearInterval(timer);
  }, [boutOn]);
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);

  // The organiser's configured side colours. This page is light chrome, so a
  // black/white side is clamped to stay readable. Previously the score, the
  // round tally and the exchange deltas were all painted raw red/blue here,
  // while the sibling pools table already resolved them properly.
  const sideColors = sideColorsFor(summary?.scoringConfig ?? null, 'light');

  // Void modal state
  const [voidTarget, setVoidTarget] = useState<Exchange | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidSaving, setVoidSaving] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);
  // Nothing is chosen in advance (UX U1): with red and "injury" preset, one press of an interrupted
  // organiser forfeited the wrong Fighter.
  const [forfeitReason, setForfeitReason] = useState<string>('');
  const [forfeitSide, setForfeitSide] = useState<'red' | 'blue' | null>(null);
  const [forfeitCanContinue, setForfeitCanContinue] = useState(true);
  const [forfeitSaving, setForfeitSaving] = useState(false);
  // Two scores, not one: an override states the whole result. Kept as strings
  // so the field can be emptied while typing without snapping back to 0.
  //
  // `null` means "untouched", and the field then SHOWS THE CURRENT SCORE rather
  // than a hard 0. Defaulting to 0 meant an organiser who picked a reason and
  // clicked — the shortest possible path — recorded 0–0 with a winner, and the
  // readers that compare scores and the readers that read winner_registration_id
  // then disagreed about that bout forever. Derived in render rather than
  // seeded by an effect, which react-hooks/set-state-in-effect forbids.
  const [overrideLosingScoreEdit, setOverrideLosingScore] = useState<string | null>(null);
  const [overrideWinningScoreEdit, setOverrideWinningScore] = useState<string | null>(null);
  const currentRedScore = match?.red_score ?? 0;
  const currentBlueScore = match?.blue_score ?? 0;
  // The bout's one plan (call 30): the summary's copy, its phase and its label, each by name.
  const plan = summary
    ? boutPlanOf(
        {
          bestOf: summary.bestOf ?? null,
          phaseType: summary.phaseType,
          matchNumberLabel: summary.matchLabel,
        },
        summary.matchFormat,
      )
    : null;
  // The board is a live surface (call 44): a running duel bout shows its open duel's points and
  // the duel pill, a finished one its duels won. The override's fields keep the row's scores.
  const board = liveBoardOf({
    redScore: currentRedScore,
    blueScore: currentBlueScore,
    redRoundWins: summary?.redRoundWins,
    blueRoundWins: summary?.blueRoundWins,
    duels: plan?.duels,
    status: match?.status ?? '',
    currentRound: summary?.currentRound ?? null,
    duelCount: plan?.rounds ?? null,
  });
  // The API hands the bout's row as the database holds it: `locked_at`.
  const lockedAt = match?.locked_at;
  const overrideLosingScore =
    overrideLosingScoreEdit ?? String(forfeitSide === 'blue' ? currentBlueScore : currentRedScore);
  const overrideWinningScore =
    overrideWinningScoreEdit ?? String(forfeitSide === 'blue' ? currentRedScore : currentBlueScore);
  const [activeForfeit, setActiveForfeit] = useState<ActiveForfeit | null>(null);
  const [voidingForfeit, setVoidingForfeit] = useState(false);
  // A finished bout takes an override, never a forfeit: the API refuses a forfeit
  // reason there ("Match is already closed"). Derived in render, not by an effect.
  const boutEnded = match?.status === 'completed';
  const reason = boutEnded && !isOverrideReason(forfeitReason) ? '' : forfeitReason;
  // A finished bout takes nothing else, so its panel is an override's before a reason is chosen.
  const isOverride = boutEnded || isOverrideReason(reason);
  const forfeitAsks = useForfeitAsks(apiUrl, summary?.tournamentId);
  const side = match && forfeitSide ? forfeitingSide(match, forfeitSide) : null;
  const isTeamBout = match !== null && forfeitingSide(match, 'red')?.kind === 'team';
  // A team has no Fighter status: its forfeit asks nothing (call 4).
  const asksCanContinue =
    !isTeamBout && forfeitQuestion(reason, forfeitAsks, summary?.phaseType).ask;
  // Derived in render, not in an effect: what a void does is a pure function of
  // the record the API just returned.
  const replacedRecord = activeForfeit?.replaced_at != null;
  const voidCopy = voidConfirmCopy(activeForfeit?.cascade, replacedRecord);
  // The bout of a closed record never took its score.
  const showsScore =
    !replacedRecord &&
    activeForfeit !== null &&
    activeForfeit.forfeiting_score !== null &&
    activeForfeit.opponent_score !== null;

  // ── Fetch ─────────────────────────────────────────────────────────────────────

  useEffect(() => {
    const controller = new AbortController();
    const quiet = quietRead.current;
    quietRead.current = false;

    const init = { signal: controller.signal };
    void Promise.all([
      apiRequest<Match>(apiUrl, `/api/v1/matches/${matchId}`, init),
      apiRequest<MatchSummary>(apiUrl, `/api/v1/matches/${matchId}/summary`, init),
      apiRequest<Exchange[]>(apiUrl, `/api/v1/matches/${matchId}/exchanges`, init),
      apiRequest<AuditEntry[]>(apiUrl, `/api/v1/matches/${matchId}/audit-log?limit=50`, init),
      apiRequest<ActiveForfeit | null>(apiUrl, `/api/v1/matches/${matchId}/forfeit`, init),
    ]).then(([matchRes, summaryRes, exRes, auditRes, forfeitRes]) => {
      // The bout and its hits: a scorekeeper may read no audit log, and their page must move too.
      if (quiet && !(matchRes.ok && summaryRes.ok && exRes.ok)) return;
      setLoading(false);
      const why = (r: ApiResult<unknown>, fallback: string) =>
        r.ok ? null : failureMessage(r, t, fallback);
      const boutUnread = t('organizer.matchDetail.boutUnread');
      setBoutError(why(matchRes, boutUnread) ?? why(summaryRes, boutUnread));
      setExchangesError(why(exRes, t('organizer.matchDetail.exchangesUnread')));
      const closed = !forfeitRes.ok && isApiForbidden(forfeitRes);
      if (!quiet || forfeitRes.ok) {
        setForfeitClosed(closed);
        setForfeitError(closed ? null : why(forfeitRes, t('organizer.matchDetail.forfeitUnread')));
      }
      if (matchRes.ok) setMatch(matchRes.data);
      if (summaryRes.ok) setSummary(summaryRes.data);
      if (exRes.ok) setExchanges(exRes.data);
      // One live record per match is a DB invariant, so this is the record a
      // second attempt would conflict with — and the one to void first.
      if (forfeitRes.ok) setActiveForfeit(forfeitRes.data);
      // Distinguish "no audit rows" from "the audit read failed" — a silent
      // `if (ok)` here is how this section stayed permanently empty unnoticed.
      // It says WHY now instead of one fixed sentence for every refusal.
      if (auditRes.ok) {
        setAuditLog(auditRes.data);
        setAuditError(null);
        return;
      }
      if (quiet) return;
      const message = failureMessage(auditRes, t, t('organizer.matchDetail.auditLoadError'));
      if (message) setAuditError(message);
    });

    return () => controller.abort();
    // `t` is memoized per locale by I18nProvider, so it only re-runs on a
    // locale switch — which is when the audit error string should change anyway.
  }, [matchId, apiUrl, refreshKey, t]);

  // ── Void exchange ─────────────────────────────────────────────────────────────

  async function handleVoid() {
    if (!voidTarget || !voidReason.trim()) {
      setVoidError(t('admin.common.reasonRequired'));
      return;
    }
    setVoidSaving(true);
    setVoidError(null);

    try {
      const r = await apiRequest<PendingReviewResponse>(
        apiUrl,
        `/api/v1/exchanges/${voidTarget.id}/void`,
        { method: 'PATCH', body: { reason: voidReason.trim() } },
      );
      if (!r.ok) {
        // The forfeit-void rule is narrow and the API says exactly which of its
        // conditions this exchange failed. That is the sentence an organiser
        // needs to decide what to do next.
        const message = correctionFailureMessage(r, t, t('admin.common.voidFailed'));
        if (message) setVoidError(message);
        return;
      }
      if (r.data.pendingReview) {
        setPendingNotice(t('organizer.matchDetail.correctionSubmitted'));
      } else {
        setPendingNotice(null);
      }
      setVoidTarget(null);
      setVoidReason('');
      setRefreshKey((k) => k + 1);
    } finally {
      setVoidSaving(false);
    }
  }

  // ── Revert void ───────────────────────────────────────────────────────────────

  async function handleRevert(exchangeId: string) {
    if (
      !(await confirm({
        confirmLabel: t('actions.confirm'),
        cancelLabel: t('actions.cancel'),
        title: t('organizer.matchDetail.restoreConfirm'),
        danger: true,
      }))
    )
      return;

    const r = await apiRequest<PendingReviewResponse>(
      apiUrl,
      `/api/v1/exchanges/${exchangeId}/revert-void`,
      { method: 'PATCH' },
    );
    if (!r.ok) {
      const message = correctionFailureMessage(r, t, t('admin.common.revertFailed'));
      if (message) toast.error(message);
      return;
    }
    if (r.data.pendingReview) {
      setPendingNotice(t('organizer.matchDetail.correctionSubmitted'));
    } else {
      setPendingNotice(null);
    }
    setRefreshKey((k) => k + 1);
  }

  async function handleUnlock() {
    const r = await apiRequest(apiUrl, `/api/v1/matches/${matchId}/unlock`, {
      method: 'POST',
    });
    if (!r.ok) {
      const message = failureMessage(r, t, t('admin.common.lockOperationFailed'));
      if (message) toast.error(message);
      return;
    }
    setRefreshKey((key) => key + 1);
  }

  /**
   * Re-opening an ENDED bout un-completes it, so it goes through the
   * pre-flight dialog rather than a bare confirm: the organiser has to be told
   * which later bouts it empties, and which of them have already been fought,
   * before the request is made rather than by reading a 409 afterwards.
   */
  async function submitReopen(discardDependentResults: boolean) {
    if (!match) return;
    setReopening(true);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/matches/${matchId}/clock`, {
        method: 'POST',
        body: {
          action: 'reopen',
          reason: 'Organizer re-opened ended match',
          discardDependentResults,
        },
      });
      if (!r.ok) {
        // Re-opening an ended bout is refused by what it would empty. The
        // pre-flight dialog says that up front, and this is the answer when
        // the state changed between the dialog and the request.
        const message = correctionFailureMessage(r, t, t('admin.common.couldNotReopenMatch'));
        if (message) toast.error(message);
        return;
      }
      setReopenOpen(false);
      setRefreshKey((key) => key + 1);
    } finally {
      setReopening(false);
    }
  }

  async function handleForfeit() {
    if (!match) return;
    if (!side || !forfeitSide) {
      toast.error(t('admin.common.missingRegistrationId'));
      return;
    }
    const name = (corner: 'red' | 'blue') =>
      summary?.[`${corner}Name`] || t(`organizer.matchDetail.${corner}`);
    const question = forfeitConfirm(t, {
      name: name(forfeitSide),
      opponent: name(forfeitSide === 'red' ? 'blue' : 'red'),
      bout: summary?.roundCode ?? '',
      reason: t(REASON_LABEL_KEY[reason] as never),
      override: isOverride ? [overrideLosingScore, overrideWinningScore] : null,
      goesOn: isTeamBout ? 'team' : asksCanContinue ? forfeitCanContinue : null,
      pool: summary?.phaseType === 'pool',
    });
    if (!(await confirm(question))) return;
    setForfeitSaving(true);
    const r = await apiRequest(apiUrl, `/api/v1/matches/${matchId}/forfeit`, {
      method: 'POST',
      body: {
        // A Fighter by Registration, a team by its id: exactly one (call 8).
        ...side.body,
        reason,
        // The DTO refuses canContinue on an override and requires the scores;
        // an override never withdraws anyone, so there is nothing to ask.
        canContinue: asksCanContinue ? forfeitCanContinue : undefined,
        explicitScores: isOverride
          ? {
              forfeitingScore: Number(overrideLosingScore) || 0,
              opponentScore: Number(overrideWinningScore) || 0,
            }
          : undefined,
      },
    });
    setForfeitSaving(false);
    if (!r.ok) {
      // A refused forfeit is a class-validator refusal as often as not, and
      // `detail` carries only the FIRST bad field. `failureMessage` joins all
      // of them, so an override with two bad scores is fixed in one pass.
      const message = correctionFailureMessage(r, t, t('admin.common.forfeitFailed'));
      if (message) toast.error(message);
      return;
    }
    setRefreshKey((key) => key + 1);
  }

  /**
   * Void the live record so another can be written.
   *
   * The API refuses a second forfeit-or-override outright — one live row per
   * match is a DB invariant — so this is the whole remedy path. It stays behind
   * a confirmation because voiding restores the previous result and, on a
   * bracket, un-advances whoever it sent through.
   *
   * The body is assembled per record: what a void does depends entirely on
   * whether this record withdrew the fighter, was written under a withdrawal,
   * or closed nothing but its own bout.
   */
  async function handleVoidForfeit() {
    if (!activeForfeit) return;
    const ok = await confirm({
      cancelLabel: t('actions.cancel'),
      title: t('organizer.bracketPage.voidRecordTitle'),
      // One paragraph, like the string this replaces — ConfirmDialog already
      // wraps `description` in a <p>, so nested block elements are invalid.
      description: voidCopy.body.map((line) => t(line.key, line.values)).join(' '),
      confirmLabel: t('organizer.bracketPage.voidRecord'),
      danger: true,
    });
    if (!ok) return;

    setVoidingForfeit(true);
    const r = await apiRequest(apiUrl, `/api/v1/match-forfeits/${activeForfeit.id}/void`, {
      method: 'PATCH',
    });
    setVoidingForfeit(false);
    if (!r.ok) {
      const message = correctionFailureMessage(r, t, t('organizer.bracketPage.voidRecordFailed'));
      if (message) toast.error(message);
      return;
    }
    setActiveForfeit(null);
    setRefreshKey((key) => key + 1);
  }

  const phase = summary
    ? phaseCrumb(`/org/${slug}/events/${eventId}`, summary.phaseType, summary.tournamentId)
    : null;

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <span className="w-8 h-8 border-2 border-border border-t-transparent rounded-full animate-spin" />
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-4xl p-8">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-muted mb-1">
        <OrgCrumb slug={slug} className="hover:text-foreground-secondary" />
        <span>/</span>
        <EventCrumb
          slug={slug}
          eventId={eventId}
          className="hover:text-foreground-secondary"
          fallback={t('organizer.matchDetail.breadcrumbEvent')}
        />
        <span>/</span>
        {phase && (
          <>
            <Link href={phase.href} className="hover:text-foreground-secondary">
              {t(phase.label, { tournament: summary?.tournamentName ?? '' })}
            </Link>
            <span>/</span>
          </>
        )}
        <span className="text-foreground font-medium">
          {summary?.roundCode ??
            match?.match_number_label ??
            t('organizer.matchDetail.breadcrumbMatch')}
        </span>
      </div>

      {/* Match header — fighters lead, canonical roundCode subtitle.
          The UUID is no longer surfaced; if the data hasn't loaded
          yet, the breadcrumb above shows the neutral "Match"
          placeholder and this block stays hidden. */}
      {(match || summary) && (
        <div className="flex items-start justify-between mb-6">
          <div>
            <h1 className="font-display font-bold text-2xl sm:text-3xl">
              {t('organizer.schedulePage.grid.versus', {
                a: summary?.redName || '?',
                b: summary?.blueName || '?',
              })}
            </h1>
            <p className="text-muted text-sm mt-0.5 font-mono">
              {summary?.roundCode ?? match?.match_number_label ?? ''}
            </p>
            {lockedAt && (
              <p className="mt-1 text-sm font-medium text-warning">
                {t('organizer.matchDetail.lockedBanner')}
              </p>
            )}
            {match?.orders_skipped_at && (
              <p className="mt-1 text-sm text-muted">
                {t('organizer.matchDetail.startedWithoutOrders')}
              </p>
            )}
          </div>
          <div className="text-right">
            {match && (
              <p className="text-3xl font-black tabular-nums">
                <span style={{ color: sideColors.red }}>{board.red}</span>
                <span className="text-muted mx-2">–</span>
                <span style={{ color: sideColors.blue }}>{board.blue}</span>
              </p>
            )}
            {board.pill && (
              <p className="mt-0.5 text-xs font-semibold text-muted tabular-nums">
                <DuelPill
                  pill={board.pill}
                  t={t}
                  redColor={sideColors.red}
                  blueColor={sideColors.blue}
                />
              </p>
            )}
            {summary && plan && runsRounds(plan) && !plan.duels && (
              <p className="mt-0.5 text-xs font-semibold text-muted tabular-nums">
                {t('organizer.matchDetail.bestOfLine', {
                  bestOf: plan.rounds,
                  round: summary.currentRound ?? 1,
                })}{' '}
                <span style={{ color: sideColors.red }}>{summary.redRoundWins ?? 0}</span>
                <span className="mx-1">–</span>
                <span style={{ color: sideColors.blue }}>{summary.blueRoundWins ?? 0}</span>
              </p>
            )}
            <div className="mt-3 flex flex-col items-end gap-1.5">
              {lockedAt && (
                <button
                  type="button"
                  onClick={() => void handleUnlock()}
                  disabled={isReadOnly}
                  title={isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:border-border disabled:opacity-50"
                >
                  {t('organizer.matchDetail.unlockMatch')}
                </button>
              )}
              {/* Re-open lets the organizer reverse a mistaken End match
                  from the scoring app. Only relevant when the match is
                  in the DB 'completed' state. Backed by the same
                  POST /matches/:id/clock {action:'reopen'} endpoint the
                  scoring app uses. */}
              {match?.status === 'completed' && (
                <button
                  type="button"
                  onClick={() => setReopenOpen(true)}
                  disabled={isReadOnly}
                  title={isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
                  className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-1.5 text-xs font-semibold text-warning hover:border-warning hover:bg-warning/20 disabled:opacity-50"
                >
                  {t('organizer.matchDetail.reopenMatch')}
                </button>
              )}
            </div>
            <UncompleteHint matchId={matchId} refreshToken={refreshKey} />
          </div>
        </div>
      )}

      {boutError && (
        <div className="mb-5">
          <ReadFailed message={boutError} onRetry={reread} />
        </div>
      )}

      {pendingNotice && (
        <div className="mb-5 rounded-lg border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning">
          {pendingNotice}
        </div>
      )}

      {/* One live record per match, so it is that record OR the form to write
          one — never both. Rendering the form beside a live record is how
          a second submission became a silent no-op reported as success. A record
          a reserve closed is not live: the reserve forfeits beside it. */}
      {match && activeForfeit && (
        <section className="mb-6 rounded-xl border border-danger/30 bg-danger/10 p-4">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-danger">
            {replacedRecord
              ? t('organizer.bracketPage.replacedRecordTitle')
              : t('organizer.bracketPage.activeRecordTitle')}
          </h2>
          <p className="mb-1 text-sm text-foreground">
            {t(
              (REASON_LABEL_KEY[activeForfeit.reason] ??
                'organizer.bracketPage.forfeitTitle') as never,
            )}
            {showsScore && (
              <span className="text-muted">
                {' '}
                · {activeForfeit.forfeiting_score}–{activeForfeit.opponent_score}
                {activeForfeit.score_policy === 'draw' &&
                  ` · ${t('organizer.bracketPage.forfeitDraw')}`}
              </span>
            )}
          </p>
          {activeForfeit.note && <p className="mb-2 text-sm text-muted">{activeForfeit.note}</p>}
          {/* The consequence, readable BEFORE the dialog opens — the panel is
              what an organiser looks at while deciding whether to click Void at
              all, and a cascaded child looks identical to a root without it. */}
          {voidCopy.hint && (
            <p className="mb-2 text-xs font-medium text-warning">
              {t(voidCopy.hint.key, voidCopy.hint.values)}
            </p>
          )}
          {!replacedRecord && (
            <p className="mb-3 text-xs text-muted">{t('organizer.bracketPage.activeRecordHint')}</p>
          )}
          <button
            type="button"
            onClick={() => void handleVoidForfeit()}
            disabled={voidingForfeit}
            className="rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-danger-foreground disabled:opacity-50"
          >
            {voidingForfeit
              ? t('organizer.matchDetail.recording')
              : t('organizer.bracketPage.voidRecord')}
          </button>
        </section>
      )}

      {/* No form over a record that could not be read: the bout may already have one. */}
      {match && forfeitError && (
        <div className="mb-6">
          <ReadFailed message={forfeitError} onRetry={reread} />
        </div>
      )}
      {match && !forfeitClosed && !forfeitError && (!activeForfeit || replacedRecord) && (
        <section className="mb-6 rounded-xl border border-danger/30 bg-danger/10 p-4">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-danger">
            {isOverride
              ? t('organizer.bracketPage.overrideTitle')
              : t('organizer.bracketPage.forfeitTitle')}
          </h2>
          <div className="grid gap-3 md:grid-cols-4">
            <select
              value={forfeitSide ?? ''}
              aria-label={t('organizer.matchDetail.forfeitWho')}
              onChange={(event) => setForfeitSide(event.target.value as 'red' | 'blue')}
              className="rounded-lg border border-danger/30 bg-surface px-3 py-2 text-sm"
            >
              <option value="" disabled>
                {t('organizer.matchDetail.forfeitWho')}
              </option>
              <option value="red">{summary?.redName || t('organizer.matchDetail.red')}</option>
              <option value="blue">{summary?.blueName || t('organizer.matchDetail.blue')}</option>
            </select>
            {/* Both groups come from @myclash/rulesets, which owns the enum —
                a reason added there appears here without a second edit. */}
            <select
              value={reason}
              aria-label={t('organizer.matchDetail.forfeitWhy')}
              onChange={(event) => setForfeitReason(event.target.value)}
              className="rounded-lg border border-danger/30 bg-surface px-3 py-2 text-sm"
            >
              <option value="" disabled>
                {t('organizer.matchDetail.forfeitWhy')}
              </option>
              {!boutEnded && (
                <optgroup
                  label={t(
                    isTeamBout
                      ? 'organizer.bracketPage.forfeitReasonGroupTeam'
                      : 'organizer.bracketPage.forfeitReasonGroup',
                  )}
                >
                  {FORFEIT_REASONS.map((each) => (
                    <option key={each} value={each}>
                      {t(REASON_LABEL_KEY[each] as never)}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={t('organizer.bracketPage.overrideReasonGroup')}>
                {OVERRIDE_REASONS.map((each) => (
                  <option key={each} value={each}>
                    {t(REASON_LABEL_KEY[each] as never)}
                  </option>
                ))}
              </optgroup>
            </select>
            {isOverride ? (
              <>
                <label className="flex items-center gap-2 text-sm text-danger">
                  {t('organizer.bracketPage.overrideLosingScore')}
                  <input
                    type="number"
                    min={0}
                    value={overrideLosingScore}
                    onChange={(event) => setOverrideLosingScore(event.target.value)}
                    className="w-20 rounded-lg border border-danger/30 bg-surface px-3 py-2 text-sm"
                  />
                </label>
                <label className="flex items-center gap-2 text-sm text-danger">
                  {t('organizer.bracketPage.overrideWinningScore')}
                  <input
                    type="number"
                    min={0}
                    value={overrideWinningScore}
                    onChange={(event) => setOverrideWinningScore(event.target.value)}
                    className="w-20 rounded-lg border border-danger/30 bg-surface px-3 py-2 text-sm"
                  />
                </label>
              </>
            ) : (
              asksCanContinue && (
                <label className="flex items-center gap-2 text-sm text-danger">
                  <input
                    type="checkbox"
                    checked={forfeitCanContinue}
                    onChange={(event) => setForfeitCanContinue(event.target.checked)}
                  />
                  {t('organizer.matchDetail.canContinue')}
                </label>
              )
            )}
            <button
              type="button"
              onClick={() => void handleForfeit()}
              disabled={forfeitSaving || isReadOnly || !forfeitSide || !reason}
              title={isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
              className="rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-danger-foreground disabled:opacity-50"
            >
              {forfeitSaving
                ? t('organizer.matchDetail.recording')
                : isOverride
                  ? t('organizer.bracketPage.overrideTitle')
                  : t('organizer.bracketPage.forfeitTitle')}
            </button>
          </div>
          {isOverride && (
            <p className="mt-3 text-xs text-muted">{t('organizer.bracketPage.overrideHint')}</p>
          )}
          {match.status === 'scheduled' && (
            <div className="mt-3">
              <FighterNotHere
                matchId={matchId}
                eventId={eventId}
                next={null}
                readOnly={isReadOnly}
                onDone={reread}
              />
            </div>
          )}
        </section>
      )}

      <div className="grid gap-8 lg:grid-cols-2">
        {/* ── Exchange list ── */}
        <section>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted mb-3">
            {exchangesError
              ? t('organizer.matchDetail.exchangesTitle')
              : t('organizer.matchDetail.exchangesHeading', { count: exchanges.length })}
          </h2>

          {exchangesError && <ReadFailed message={exchangesError} onRetry={reread} />}
          {exchanges.length === 0 && exchangesError ? null : exchanges.length === 0 ? (
            <p className="text-muted text-sm">{t('organizer.matchDetail.noExchanges')}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {exchanges.map((ex) => (
                <div
                  key={ex.id}
                  className={[
                    'border rounded-xl px-4 py-3 text-sm',
                    ex.voided
                      ? 'border-border bg-background opacity-60'
                      : 'border-border bg-surface',
                  ].join(' ')}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted font-mono w-6">#{ex.sequence}</span>
                        <span
                          className={[
                            'font-medium',
                            ex.voided ? 'line-through text-muted' : 'text-foreground',
                          ].join(' ')}
                        >
                          {exchangeLabel(ex, t)}
                        </span>
                        {ex.voided && (
                          <span className="text-xs bg-danger/10 text-danger px-1.5 py-0.5 rounded font-medium">
                            {t('organizer.matchDetail.voidedBadge')}
                          </span>
                        )}
                      </div>
                      {ex.voided && ex.voided_reason && (
                        <p className="text-xs text-muted mt-0.5 ml-8">
                          {t('organizer.matchDetail.voidReasonLine', { reason: ex.voided_reason })}
                        </p>
                      )}
                      <p className="text-xs text-muted mt-0.5 ml-8">
                        {new Date(ex.occurredAt).toLocaleTimeString(localeToBcp47(locale))}
                        {(ex.red_score_delta !== 0 || ex.blue_score_delta !== 0) && (
                          <span className="ml-2">
                            {ex.red_score_delta > 0 && (
                              <span style={{ color: sideColors.red }}>
                                {t('organizer.matchDetail.redDelta', {
                                  delta: ex.red_score_delta,
                                })}{' '}
                              </span>
                            )}
                            {ex.blue_score_delta > 0 && (
                              <span style={{ color: sideColors.blue }}>
                                {t('organizer.matchDetail.blueDelta', {
                                  delta: ex.blue_score_delta,
                                })}
                              </span>
                            )}
                          </span>
                        )}
                      </p>
                    </div>

                    {/* Actions */}
                    <div className="flex gap-2 flex-shrink-0">
                      {!ex.voided ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="text-danger"
                          onClick={() => {
                            setVoidTarget(ex);
                            setVoidReason('');
                            setVoidError(null);
                          }}
                        >
                          {t('organizer.matchDetail.voidAction')}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleRevert(ex.id)}
                        >
                          {t('organizer.matchDetail.restoreAction')}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {match && (
            <ScoreCorrections
              matchId={matchId}
              refreshKey={refreshKey}
              red={{
                id: sideKey(match.red_registration_id, match.red_team_id),
                name: summary?.redName || t('organizer.matchDetail.red'),
              }}
              blue={{
                id: sideKey(match.blue_registration_id, match.blue_team_id),
                name: summary?.blueName || t('organizer.matchDetail.blue'),
              }}
              onRetry={reread}
            />
          )}
        </section>

        {/* ── Audit log ── */}
        <section>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted mb-3">
            {t('organizer.matchDetail.auditHeading')}
          </h2>

          {auditError ? (
            <p className="text-danger text-sm">{auditError}</p>
          ) : auditLog.length === 0 ? (
            <p className="text-muted text-sm">{t('organizer.matchDetail.noAudit')}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {auditLog.map((entry) => (
                <div key={entry.id} className="border border-border rounded-xl px-4 py-3 text-xs">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-mono bg-border px-1.5 py-0.5 rounded text-foreground-secondary">
                      {entry.action}
                    </span>
                    <span className="text-muted">
                      {new Date(entry.createdAt).toLocaleString(localeToBcp47(locale))}
                    </span>
                  </div>
                  <p className="text-muted">
                    {t('organizer.matchDetail.byLabel')}{' '}
                    <span className="font-medium text-foreground-secondary">
                      {entry.actorDisplayName ?? '—'}
                    </span>
                    {entry.entityLabel && (
                      <span className="text-muted">{` · ${entry.entityLabel}`}</span>
                    )}
                  </p>
                  <div className="mt-1">
                    <PayloadCell payload={entry.payloadJson} labels={entry.payloadLabels ?? {}} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Void modal */}
      {voidTarget && (
        <Modal
          open
          onClose={() => setVoidTarget(null)}
          busy={voidSaving}
          size="sm"
          title={t('organizer.matchDetail.voidModalTitle', { seq: voidTarget.sequence })}
          description={exchangeLabel(voidTarget, t)}
          footer={
            <>
              <button
                onClick={() => setVoidTarget(null)}
                className="text-sm text-muted hover:text-foreground-secondary px-4 py-2"
              >
                {t('organizer.matchDetail.cancel')}
              </button>
              <button
                onClick={() => void handleVoid()}
                disabled={voidSaving || !voidReason.trim()}
                className="bg-danger hover:bg-danger-hover disabled:opacity-50 text-danger-foreground font-semibold py-2 px-5 rounded-lg text-sm transition-colors"
              >
                {voidSaving
                  ? t('organizer.matchDetail.voiding')
                  : t('organizer.matchDetail.voidExchange')}
              </button>
            </>
          }
        >
          <div>
            <label className="block text-sm font-medium text-foreground-secondary mb-1">
              {t('organizer.matchDetail.voidReasonLabel')}
            </label>
            <textarea
              aria-label={t('organizer.matchDetail.voidReasonLabel')}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              rows={3}
              placeholder={t('organizer.matchDetail.voidReasonPlaceholder')}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent resize-none"
            />
          </div>

          {voidError && (
            <p className="text-sm text-danger mt-2" role="alert">
              {voidError}
            </p>
          )}
        </Modal>
      )}
      {confirmDialog}
      <UncompleteDialog
        // Remount per opening: the tick must never be inherited from last time.
        key={reopenOpen ? 'uncomplete-open' : 'uncomplete-closed'}
        matchId={matchId}
        open={reopenOpen}
        refreshToken={refreshKey}
        busy={reopening}
        onCancel={() => setReopenOpen(false)}
        onConfirm={(discard) => void submitReopen(discard)}
      />
    </main>
  );
}
