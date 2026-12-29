'use client';

/**
 * ScoringColumn — per-side scoring column for the redesigned scoreboard.
 *
 * Renders, top-to-bottom for ONE fighter side:
 *   1. Fighter name, with the colour chip of a team
 *   2. Club (optional)
 *   3. Big score numeral
 *   4. Card-counter chips (one per ruleset card colour), then the protest button
 *   5. CLEAN HIT section header + ruleset-driven clean buttons
 *   6. AFTERBLOW section header + ruleset-driven afterblow buttons
 *   7. PENALTIES section header + ruleset entry picker + direct cards
 *
 * The component is rendered TWICE in the new layout — once for `red`
 * on the left, once for `blue` on the right. The centre column
 * (timer, clock controls, Double, No exchange, events list) is a
 * separate ScoringCenterControls component between the two columns.
 *
 * All visual colour comes from `sideStyle()` against the tournament's
 * configured `scoringConfig.display.sideColors.{red,blue}` — never
 * hardcoded.
 */

import { useMemo, useState, type ReactNode } from 'react';
import type { TournamentScoringConfig } from '@myclash/types';
import { afterblowButtonPoints } from './afterblow-button';
import { useI18n } from '@myclash/next-i18n/client';
import { useScoringTheme } from '../theme/ThemeProvider';
import { legibleOn, outlineInkOn, sideStyle, TeamChip } from '@myclash/ui';
import type { PenaltyCard, PenaltyRulesetEntry } from '../hooks/usePenalties';
import type { MatchScoringData } from '../hooks/useMatchScoringData';
import type { ExchangeSide, UseScoringSubmitResult } from '../hooks/useScoringSubmit';
import { cardAsksFirst } from '../lib/card-asks-first';
import { cardWord } from '../lib/card-word';
import {
  groupLabelOf,
  quickEntriesOf,
  searchedEntries,
  sortedEntries,
} from '../lib/penalty-entries';
import { queueCard } from '../offline/card-queue';
import type { QueuedSide } from '../offline/queued-side';
import type { SyncEngine } from '../offline/sync';
import { AskFirstDialog } from './AskFirstDialog';
import { OnPisteLine } from './OnPisteLine';
import { ProtestControl } from './ProtestControl';
import { ReadFailed } from './ReadFailed';

interface ScoringColumnProps {
  side: ExchangeSide;
  matchId: string;
  /** The protest button is live (`protestButtonLive`): longer than card entry. */
  protestLive: boolean;
  /** The pad's one protest tap (`useProtestTap` in `MatchView`), for this column's corner. */
  onProtestTap: (corner: ExchangeSide) => Promise<string | null>;
  nextSequence: number;
  /**
   * Durable-sync engine. A card goes through the outbox like a hit, so this is
   * what pushes it out once it is safely on disk.
   */
  syncEngine?: SyncEngine | null;
  /** The side this column scores for, a Fighter or a team (`sideOf`); null while still to come. */
  boutSide: QueuedSide | null;
  fighterName: string;
  club?: string | null;
  /** A team side's colour chip, beside its name (call 6); null for a Fighter's side. */
  teamColour: string | null;
  score: number;
  /**
   * How much of `score` is still queued on the tablet and not yet on the
   * server. Zero means the number is the server's. Non-zero marks it
   * provisional — the referee is looking at their own hits plus the last thing
   * the server confirmed, which is the honest answer offline and better than a
   * number that has silently stopped moving.
   */
  provisionalDelta?: number;
  /** This side has won by reaching the point cap — highlights the score gold + cup. */
  reachedCap?: boolean;
  /** The score is the tablet's copy of the bout, not the server's word (`kept-bout.ts`). */
  unconfirmed?: boolean;
  /** This side currently leads (not yet capped) — adds a subtle side-colour glow. */
  leading?: boolean;
  /** Locked match → read-only: hide the action controls, show score/name/cards only. */
  readOnly?: boolean;
  /** Point cap, shown as an "X / cap" caption + progress bar in normal scoring. */
  pointCap?: number;
  /** Reverse (zero-loses) scoring — suppresses the "X / cap" caption. */
  reverse?: boolean;
  config: TournamentScoringConfig;
  scoringEnabled: boolean;
  canScore: boolean;
  /** Match-clock position (accumulated active ms) — stamped on the
   *  penalty so the timeline shows match-clock time. */
  clockTimeMs: number | null;
  submit: UseScoringSubmitResult;
  /** A card was written on the tablet: the bout's sequence moves on. */
  onPenaltyRecorded: () => void;
  /**
   * The match's events, read once by `MatchView`.
   *
   * This column used to call `usePenalties` itself, and it renders twice — so
   * two of the four live copies of a three-request hook were here, re-running
   * on every scored hit.
   */
  scoring: MatchScoringData;
  /** "Change fighter" of a team with a named member: it sits on the team's `OnPisteLine`. */
  changeFighter?: ReactNode;
  /** "Duel lost" of a team side of a series of duels, named or not (`DuelLostButton`). */
  duelLost?: ReactNode;
  /** "Swap done" of a team with no names, under its name (`SwapDoneButton`). */
  swapDone?: ReactNode;
}

// raw-color-exempt -- penalty-card colours are DOMAIN values, not decoration:
// a yellow card is yellow on any surface, in any theme, at every event in the
// world. Same rule as the fighter corners (see theme.css) — themeing these
// would misreport a sanction. Kept literal rather than tokenized because they
// must never follow a [data-theme] scope.
const CARD_CHIP_COLOR: Record<PenaltyCard, string> = {
  yellow: 'bg-yellow-500',
  red: 'bg-red-600',
  black: 'bg-gray-900 ring-1 ring-inset ring-foreground/50',
};

// The ink each card's fill brings (D26: a fill takes its own ink). White on yellow was 1.92:1.
// raw-color-exempt -- the inks of the domain colours above.
const CARD_CHIP_INK: Record<PenaltyCard, string> = {
  yellow: 'text-slate-900',
  red: 'text-white',
  black: 'text-white',
};

/** A penalty-list entry as a card carries it: its id for the server, its name for a held row. */
const listedCard = (entry: { id: string; short_name: string }) => ({
  rulesetEntryId: entry.id,
  cardName: entry.short_name,
});

export function ScoringColumn({
  side,
  matchId,
  protestLive,
  onProtestTap,
  nextSequence,
  syncEngine,
  boutSide,
  fighterName,
  club,
  teamColour,
  score,
  provisionalDelta = 0,
  reachedCap,
  unconfirmed,
  leading,
  readOnly = false,
  pointCap,
  reverse,
  config,
  scoringEnabled,
  canScore,
  clockTimeMs,
  submit,
  onPenaltyRecorded,
  scoring,
  changeFighter,
  duelLost,
  swapDone,
}: ScoringColumnProps) {
  const { t } = useI18n();
  const { padScope } = useScoringTheme();
  const style = sideStyle(config, side);
  const otherStyle = sideStyle(config, side === 'red' ? 'blue' : 'red');
  const visibleClean = config.buttons.clean.filter((b) => b.visible);
  const visibleAfterblows = config.buttons.afterblow.filter((b) => b.visible);
  const { ruleset, ruleSetCards, countFor, resolveCard } = scoring;
  // The cards, protests and offences of this side are found by its side key.
  const sideId = boutSide?.id ?? null;
  // Per fighter, not per match: a card against blue used to be announced under
  // red's numeral too, because the count was the whole match's.
  const queuedCards = scoring.queuedCardsFor(sideId);

  const entries = useMemo(() => sortedEntries(ruleset?.penalty_ruleset_entries ?? []), [ruleset]);

  // Admin-pinned quick-pick penalties (config.display.quickPenalties = ref_numbers).
  const quickEntries = useMemo(
    () => quickEntriesOf(entries, config.display.quickPenalties),
    [entries, config.display.quickPenalties],
  );

  const [penaltyQuery, setPenaltyQuery] = useState('');
  const [penaltyError, setPenaltyError] = useState<string | null>(null);
  const [penaltySubmitting, setPenaltySubmitting] = useState(false);
  const penaltyDisabled = !scoringEnabled || penaltySubmitting;

  const filteredEntries = useMemo(
    () => searchedEntries(entries, penaltyQuery),
    [entries, penaltyQuery],
  );

  /**
   * Record a card — durable-first, exactly like a hit.
   *
   * This used to POST straight out, so a card issued in a hall with no wifi
   * errored and was LOST: the referee had to remember it and re-enter it later.
   * A card is a scored artefact that changes the score through the ruleset, so
   * it belongs in the same queue an exchange goes through.
   *
   * Nothing server-side had to change for this. `match_penalties.client_uuid`
   * is NOT NULL UNIQUE (migration 0016), penalties.service.ts already dedupes
   * on it, and `occurred_at` is client-supplied — so a card that drains twenty
   * minutes later still records the moment the referee raised it. Only the
   * outbox path was missing.
   */
  async function submitPenalty(payload: ReturnType<typeof listedCard>) {
    // A column with no Fighter yet: the card has nobody to go to. The server refuses it too.
    if (boutSide === null) {
      setPenaltyError(t('pad.corrections.boutSideMissing'));
      return;
    }
    setPenaltySubmitting(true);
    setPenaltyError(null);
    try {
      await queueCard({
        matchId,
        sequence: nextSequence,
        side: boutSide,
        clockTimeMs,
        bout: submit.bout,
        round: submit.round,
        cardedColor: side,
        ...payload,
      });
      // Online this drains immediately; offline it stays queued and goes on
      // reconnect. A refusal on drain (locked match, stale sequence) lands in
      // the quarantine inbox and reddens the sync bar — the existing path for a
      // refused scored artefact. The press does not wait for it (ruling 316).
      syncEngine?.sendBehind();
      onPenaltyRecorded();
      // The card is written on the tablet: the next penalty starts from the
      // whole list (quick win P15). A write that failed keeps the search.
      setPenaltyQuery('');
    } catch (err) {
      // The store's own words (Dexie's, in English) go to the console, as `writeHit`'s do.
      console.error('[pad] a card could not be written on the tablet', err);
      setPenaltyError(t('scoring.lice.hitNotSaved'));
    } finally {
      setPenaltySubmitting(false);
    }
  }

  // A red or black card of the list waits here for the referee's yes.
  const [askedCard, setAskedCard] = useState<{
    entry: PenaltyRulesetEntry;
    card: 'red' | 'black';
  } | null>(null);

  /**
   * A penalty of the list was tapped. The card this fighter will get decides:
   * yellow is given at the tap, red and black ask first (`cardAsksFirst`). The
   * list scrolls, and a scroll that lands as a tap must not disqualify anyone.
   */
  function pickPenalty(entry: PenaltyRulesetEntry) {
    const card = resolveCard(entry, sideId);
    if (cardAsksFirst(card)) setAskedCard({ entry, card });
    else void submitPenalty(listedCard(entry));
  }

  return (
    // `data-side` on the root is what lets a test (or a debugging operator)
    // address ONE side: this component renders twice and every control inside
    // it — clean, afterblow, penalty rows, card chips — exists in both copies.
    <div className="flex flex-col gap-3 px-2" data-testid="scoring-column" data-side={side}>
      {/* Fighter name + club, first: the column says whose it is — live winner cup beside the
          name once capped. A heading, so the column's first paragraph stays the score. */}
      <div className="text-center">
        <h2 className="flex items-center justify-center gap-2 text-3xl font-bold leading-tight text-foreground">
          {reachedCap && <span aria-hidden>🏆</span>}
          <TeamChip colour={teamColour} />
          <span className="min-w-0 truncate">{fighterName}</span>
        </h2>
        {club && <div className="mt-0.5 truncate text-lg text-muted">{club}</div>}
      </div>
      {/* Score numeral — gold when capped (winner), subtle side-colour glow when
          leading. Gold via the token, not a literal: theme.css brightens it to
          #fbbf24 on dark and keeps #f59e0b on light, so a hardcoded hex would
          wash out on a light pad. */}
      <p
        className="text-center text-8xl font-black tabular-nums leading-none mt-2"
        style={{
          color: reachedCap ? 'var(--color-gold)' : legibleOn(style.border, padScope),
          textShadow: reachedCap
            ? '0 0 14px color-mix(in srgb, var(--color-gold) 55%, transparent)'
            : leading
              ? `0 0 14px ${style.border}`
              : 'none',
        }}
      >
        {score}
      </p>
      {unconfirmed && (
        <p
          data-testid="score-unconfirmed"
          className="mt-1 text-center text-sm font-bold uppercase tracking-wide text-warning"
        >
          {t('scoring.match.scoreUnconfirmed')}
        </p>
      )}
      {/* Under the numeral, deliberately OUTSIDE the button grid:
          08-offline-custom-ruleset asserts that no `clean-hit-button` contains
          the text "+2", so any numeric annotation inside those buttons would
          red it — and would be the wrong place anyway, since this is about the
          score rather than about what a button does. */}
      {(provisionalDelta !== 0 || queuedCards.priced > 0 || queuedCards.unpriced > 0) && (
        <p
          data-testid="provisional-score"
          data-provisional-delta={provisionalDelta}
          data-queued-cards={queuedCards.priced}
          data-unpriced-cards={queuedCards.unpriced}
          className="mt-1 text-center text-sm font-semibold leading-tight text-warning"
        >
          {provisionalDelta !== 0 &&
            t('scoring.lice.provisionalScore', { delta: String(provisionalDelta) })}
          {/* A priced card is in the numeral even when it is worth nothing —
              yellow and black both cost zero under the built-in rulebook — so
              this line is the only thing that tells the referee the tablet
              heard the most common card there is. */}
          {queuedCards.priced > 0 && (
            <span className="block font-normal">
              {t('scoring.lice.provisionalCardIncluded', { count: String(queuedCards.priced) })}
            </span>
          )}
          {queuedCards.unpriced > 0 && (
            <span className="block font-normal">
              {t('scoring.lice.provisionalCardExcluded', { count: String(queuedCards.unpriced) })}
            </span>
          )}
        </p>
      )}
      {pointCap !== undefined && !reverse && (
        <>
          <p className="-mt-2 text-center text-sm font-semibold tabular-nums text-muted">
            {`${score} / ${pointCap}`}
          </p>
          {/* Cap-progress bar */}
          <div className="mx-auto h-1 w-24 overflow-hidden rounded-full bg-surface">
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${Math.min(100, Math.round((score / pointCap) * 100))}%`,
                backgroundColor: reachedCap ? 'var(--color-gold)' : style.border,
              }}
            />
          </div>
        </>
      )}

      <OnPisteLine side={boutSide} rows={scoring.lineups}>
        {!readOnly && changeFighter}
      </OnPisteLine>
      {!readOnly && duelLost}
      {!readOnly && swapDone}

      {/* Card-counter chips (ruleset-driven), then the protest button: the chips
          show, the button records. */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {ruleSetCards.map((card) => {
          const count = countFor(sideId, card);
          return (
            <span
              key={card}
              data-testid="card-chip"
              data-card={card}
              data-count={count}
              title={t('scoring.lice.cardCounterTooltip', {
                card: cardWord(card, t),
                fighter: fighterName,
              })}
              // At zero the chip turns neutral at full ink and a swatch keeps the card's colour;
              // it was the card's fill at 30%, 1.2:1 to 2.7:1 (D40: quiet by colour, not by fade).
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-bold ${
                count === 0
                  ? 'border border-border text-foreground-secondary'
                  : `${CARD_CHIP_COLOR[card]} ${CARD_CHIP_INK[card]}`
              }`}
            >
              <span
                className={`inline-block h-2 w-2 rounded-sm ${
                  count === 0 ? CARD_CHIP_COLOR[card] : 'bg-white/70'
                }`}
              />
              {/* The server's cards were not read: what the tablet holds is the least there is. */}
              {!scoring.cardsUnread ? count : count === 0 ? '–' : `${count}+`}
            </span>
          );
        })}
        <ProtestControl
          side={side}
          matchId={matchId}
          sideId={sideId}
          fighterName={fighterName}
          disabled={!protestLive || readOnly}
          onProtestTap={onProtestTap}
          config={config}
          entries={entries}
          cardEntryLive={scoringEnabled}
          scoring={scoring}
          onOfferAccepted={(entry) => void submitPenalty(listedCard(entry))}
          onTapFailed={() => setPenaltyError(t('scoring.lice.hitNotSaved'))}
        />
      </div>

      {/* CLEAN HIT */}
      {!readOnly && visibleClean.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">
            {t('scoring.lice.cleanHitsHeader')}
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {visibleClean.map((btn) => (
              <button
                key={btn.label}
                data-testid="clean-hit-button"
                data-side={side}
                onClick={() => submit.submitClean(side, btn)}
                disabled={submit.submitting || !canScore}
                className="min-h-[56px] rounded-xl border-2 font-black text-xl disabled:opacity-40 transition-colors touch-manipulation"
                // The border is the button's edge: clamped, so a black corner's
                // button shows on the dark pad (1.13:1 raw) and a white one on light (D41).
                style={{
                  backgroundColor: style.panel,
                  borderColor: legibleOn(style.border, padScope),
                  color: style.text,
                }}
              >
                {btn.label}
                <span className="block text-[11px] font-semibold opacity-70">
                  {t('scoring.lice.pointsLabel')}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* AFTERBLOW */}
      {!readOnly && visibleAfterblows.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">
            {t('scoring.lice.afterblowHeader')}
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {visibleAfterblows.map((btn) => {
              const d = afterblowButtonPoints(config.afterblowMode, btn);
              const isFull = d.layout === 'pills';
              return (
                <button
                  key={btn.label}
                  data-testid="afterblow-button"
                  data-side={side}
                  onClick={() => submit.submitAfterblow(side, btn)}
                  disabled={submit.submitting || !canScore}
                  className="min-h-[56px] rounded-xl border-2 bg-transparent font-bold text-lg flex flex-col items-center justify-center gap-1 disabled:opacity-40 transition-colors touch-manipulation"
                  // `bg-transparent`, so the ink lands on the PAGE, not on
                  // style.panel — style.text would be near-white on a light pad.
                  style={{ borderColor: style.border, color: outlineInkOn(style, padScope) }}
                  title={
                    isFull
                      ? t('scoring.pad.afterblowTitleFull', {
                          attacker: fighterName,
                          defender: '—',
                          attackerPts: d.attackerDelta,
                          defenderPts: d.defenderDelta,
                        })
                      : t('scoring.pad.afterblowTitleDeductive', {
                          attacker: fighterName,
                          defender: '—',
                          attackerPts: d.attackerDelta,
                        })
                  }
                >
                  {isFull ? (
                    // Full mode: drop the numeric label; two side-coloured pills show who scores.
                    <span className="flex items-center gap-1.5">
                      <span
                        className="inline-block min-w-[34px] rounded-md px-2 py-0.5 text-sm font-extrabold tabular-nums"
                        style={{ backgroundColor: style.panel, color: style.text }}
                      >
                        +{d.attackerDelta}
                      </span>
                      <span
                        className="inline-block min-w-[34px] rounded-md px-2 py-0.5 text-sm font-extrabold tabular-nums"
                        style={{ backgroundColor: otherStyle.panel, color: otherStyle.text }}
                      >
                        +{d.defenderDelta}
                      </span>
                    </span>
                  ) : (
                    // Deductive mode: keep the label + the net points the striker keeps.
                    <>
                      {btn.label}
                      <span className="block text-[11px] font-normal opacity-70">
                        {`${d.attackerDelta} ${t(d.pointsKey)}`}
                      </span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* PENALTIES — inline picker (hidden in the read-only / locked view). */}
      {!readOnly && (
        <div className="flex flex-col gap-2 mt-6 border-t border-border pt-4">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">
            {t('scoring.lice.penaltiesHeader')}
          </p>

          {penaltyError && (
            <p className="rounded-lg bg-danger/15 px-3 py-2 text-xs text-danger">{penaltyError}</p>
          )}

          {quickEntries.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {quickEntries.map((entry) => {
                // The card this fighter will ACTUALLY get, not the
                // first-occurrence one. `sanctions[0]` said yellow on a
                // fighter's second offence in the group while the server issued
                // red — wrong online as much as offline.
                const card = resolveCard(entry, sideId);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-testid="quick-penalty-button"
                    data-entry-id={entry.id}
                    disabled={penaltyDisabled}
                    onClick={() => pickPenalty(entry)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-2 text-xs font-semibold text-foreground hover:border-warning disabled:opacity-40"
                  >
                    {card && (
                      <span
                        className={`inline-block h-2.5 w-2.5 rounded-sm ${CARD_CHIP_COLOR[card]}`}
                      />
                    )}
                    {entry.short_name}
                  </button>
                );
              })}
            </div>
          )}

          <input
            data-testid="penalty-search"
            value={penaltyQuery}
            onChange={(e) => setPenaltyQuery(e.target.value)}
            placeholder={t('scoring.lice.penaltySearch')}
            aria-label={t('scoring.lice.penaltySearch')}
            className="min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-warning"
          />

          <div className="max-h-[220px] space-y-1.5 overflow-y-auto pr-1">
            {scoring.catalogue === 'missing' && (
              <ReadFailed
                message={t('scoring.lice.penaltiesUnread')}
                onRetry={scoring.readEventsAgain}
              />
            )}
            {scoring.catalogue === 'read' && entries.length === 0 && (
              <p className="text-center text-xs text-muted py-3">
                {t('scoring.lice.penaltiesNone')}
              </p>
            )}
            {entries.length > 0 && filteredEntries.length === 0 && (
              <p data-testid="penalty-no-match" className="text-center text-xs text-muted py-3">
                {t('scoring.lice.penaltiesNoMatch', { query: penaltyQuery.trim() })}
              </p>
            )}
            {filteredEntries.slice(0, 30).map((entry) => (
              <PenaltyEntryRow
                key={entry.id}
                entry={entry}
                groupLabel={groupLabelOf(
                  ruleset?.group_names,
                  entry.group_number,
                  t('scoring.penalties.group'),
                )}
                disabled={penaltyDisabled}
                card={resolveCard(entry, sideId)}
                onClick={() => pickPenalty(entry)}
              />
            ))}
          </div>
        </div>
      )}

      <AskFirstDialog
        open={askedCard !== null}
        onClose={() => setAskedCard(null)}
        onConfirm={() => {
          const asked = askedCard;
          setAskedCard(null);
          if (asked) void submitPenalty(listedCard(asked.entry));
        }}
        title={t('scoring.lice.directCardConfirmTitle')}
        message={
          askedCard
            ? t('scoring.lice.listCardConfirmBody', {
                card: cardWord(askedCard.card, t),
                fighter: fighterName,
                penalty: askedCard.entry.short_name,
              })
            : ''
        }
        confirmLabel={t('scoring.lice.directCardConfirm')}
      />

      {/* Silence unused warning — otherStyle reserved for cross-side UI hooks. */}
      <span className="hidden" aria-hidden style={{ color: otherStyle.muted }} />
    </div>
  );
}

function PenaltyEntryRow({
  entry,
  groupLabel,
  disabled,
  onClick,
  card,
}: {
  entry: PenaltyRulesetEntry;
  groupLabel: string;
  disabled: boolean;
  onClick: () => void;
  /** Resolved by the caller — see `resolveCard` in useMatchScoringData. */
  card: PenaltyCard | undefined;
}) {
  return (
    <button
      type="button"
      data-testid="penalty-entry-button"
      data-entry-id={entry.id}
      disabled={disabled}
      onClick={onClick}
      className="w-full min-h-[44px] rounded-lg border border-border bg-surface px-3 py-2 text-left text-sm hover:border-warning disabled:opacity-40 flex items-center gap-2"
    >
      <div className="flex-1 min-w-0">
        <span className="font-semibold text-foreground">
          {entry.ref_number}. {entry.short_name}
        </span>
        <span className="block text-[10px] text-muted truncate">
          <span className="mr-1.5 rounded bg-border px-1 py-0.5 font-semibold text-foreground-secondary">
            {groupLabel}
          </span>
          {entry.description}
        </span>
      </div>
      {card && (
        <span className={`inline-block h-5 w-5 rounded ${CARD_CHIP_COLOR[card]} flex-shrink-0`} />
      )}
    </button>
  );
}
