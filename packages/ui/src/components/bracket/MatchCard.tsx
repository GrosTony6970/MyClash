import * as React from 'react';
import { isLiveStatus, resolveMatchWinner } from '@myclash/types';
import { knownBoardOf } from '@myclash/types/screen-board';
import { accentClassFor, accentInkClassFor, tintBgClassFor } from '../../utils/color-token';
import { SkillBadge } from '../SkillBadge';
import { TeamChip } from '../team-chip';
import { isOwnSide } from '../../utils/exchange-timeline';
import type { RoundTranslator } from '../../utils/round-label';
import { statusLabel } from '../../utils/status-label';
import type { BracketSlotData, ColorToken } from './types';
import type { CardMoves } from './advance-keys';
import { BracketHighlightContext } from './highlight-context';
import { refereeRowKey } from './referee-row-key';

export interface MatchCardProps extends Partial<CardMoves> {
  slot: BracketSlotData;
  /** The app's translator: the card words nothing in English itself (X4). */
  t: RoundTranslator;
  /**
   * The tournament's configured side colours. Required, not defaulted: a
   * silent `'red'`/`'blue'` fallback here is exactly how a green-vs-purple
   * tournament ended up with a red-and-blue bracket.
   */
  redColor: ColorToken;
  blueColor: ColorToken;
  onClick?: (matchId: string | null, slotId: string, liceId: string | null) => void;
  onOverride?: (slotId: string) => void;
  /** Registers the card's outer element for connector geometry. */
  registerRef?: (slotId: string, el: HTMLDivElement | null) => void;
  /**
   * Render this card with the championship-final accent (gold border + glow).
   * Driven from `BracketView` — the last main-round non-bronze slot.
   */
  isChampionshipMatch?: boolean;
  /**
   * Render with the bronze-match style (dashed border, bronze accent).
   * Set by the bronze block in `BracketView`.
   */
  isBronzeMatch?: boolean;
  /**
   * Short human-readable identifier for this match (e.g. `LSW-QF-M1`).
   * Computed by the caller via `formatRoundCode` from `@myclash/types` —
   * the card doesn't know about weapons, pools, or bracket sizes.
   */
  roundCode?: string;
}

// Referee status dot — mirrors the public Pool List footer palette so pool +
// bracket referees read identically ('assigned' is neutral like other non-
// confirmed/pending states).
function refStatusDot(status: string): string {
  if (status === 'confirmed') return 'bg-emerald-500';
  if (status === 'pending') return 'bg-amber-500';
  return 'bg-slate-400';
}

/**
 * A slot's pill: its colour, and its bout's state in the one word every screen says (X1).
 * The server sends the bout's own `matches.status` (`scheduled` for a slot with no bout yet).
 */
function statusPill(status: string, t: RoundTranslator): { label: string; cls: string } {
  const label = statusLabel('match', status, t);
  switch (status) {
    case 'completed':
      return { label, cls: 'bg-emerald-100 text-emerald-700' };
    case 'running':
    case 'paused':
      return { label, cls: 'bg-amber-100 text-amber-800' };
    case 'ready':
      return { label, cls: 'bg-amber-100 text-amber-700' };
    case 'forfeit':
    case 'disqualified':
      return { label, cls: 'bg-slate-200 text-slate-600' };
    default:
      return { label, cls: 'bg-slate-100 text-slate-600' };
  }
}

export function MatchCard({
  slot,
  t,
  redColor,
  blueColor,
  onClick,
  onOverride,
  registerRef,
  isChampionshipMatch = false,
  isBronzeMatch = false,
  roundCode,
  slideRed = false,
  slideBlue = false,
  stampRed = false,
  stampBlue = false,
}: MatchCardProps) {
  const isTbd =
    (slot.redFighterName === null || slot.blueFighterName === null) && slot.status !== 'completed';
  const isLive = isLiveStatus(slot.status);
  const isReadyOrLive = slot.status === 'ready' || isLive;
  const isCompleted = slot.status === 'completed';
  const pill = statusPill(slot.status, t);
  const redWins = isCompleted && winsThisRow('red', slot);
  const blueWins = isCompleted && winsThisRow('blue', slot);
  const board = cardBoard(slot);

  const { highlightSideId, youLabel, showReferees, refereeSelfKeys, highlightLiceId, scoreHref } =
    React.useContext(BracketHighlightContext);
  const padHref = slot.matchId ? scoreHref?.(slot.matchId) : null;
  const isOnHighlightedLice = !!highlightLiceId && slot.liceId === highlightLiceId;
  const referees = slot.referees ?? [];
  // The "you" mark is by side key: her Registration, or her team. No highlight, or an empty one,
  // is nobody: two empty ids are not one side.
  const redIsYou = isOwnSide(slot.redSideId, highlightSideId);
  const blueIsYou = isOwnSide(slot.blueSideId, highlightSideId);

  /**
   * A per-piste bracket is SCOPED to one Lice, not merely annotated with it.
   *
   * The scoring app's piste screen is the only caller that sets
   * `highlightLiceId`, and on that screen the bracket answers one question:
   * which of these is mine. So the same flag that rings this Lice's cards also
   * decides which cards are live — ring them, dim the rest, and let only them
   * open. The match list and the pool table on that same screen already refuse
   * to open another piste's bout, and for a reason worth repeating: a tap that
   * opens someone else's pad mid-event is how a bout gets recorded twice.
   *
   * Admin and public set no `highlightLiceId`, so `liceScoped` is false there
   * and every card stays exactly as interactive as it is today — INCLUDING the
   * empty ones, which the admin bracket needs clickable to open its override
   * modal. That is what the `liceScoped ?` branch protects, and the reason this
   * is gated rather than made unconditional.
   */
  const liceScoped = !!highlightLiceId;
  const actionable = liceScoped ? isOnHighlightedLice && !!slot.matchId : true;

  const handleClick =
    onClick && actionable ? () => onClick(slot.matchId, slot.id, slot.liceId ?? null) : undefined;

  // Border + background priority: championship > bronze > TBD > ready/live > default.
  const borderClass = isChampionshipMatch
    ? 'border border-amber-400 ring-1 ring-amber-200 shadow-amber-100/40'
    : isBronzeMatch
      ? 'border border-dashed border-amber-700/60'
      : isTbd
        ? 'border border-dashed border-slate-300'
        : isReadyOrLive
          ? 'border border-amber-200'
          : 'border border-slate-200';
  // Outer fill stays neutral white — the per-row tint set by each
  // FighterRow does the colour-coding. Adding an amber/slate card
  // background here would fight the row tints visually.
  // The lice highlight COMPOSES with borderClass instead of joining its
  // priority ladder, so a championship match on the highlighted lice keeps both
  // signals. A ring and not a thicker border on purpose: BracketConnectors
  // measures these elements to place its SVG endpoints, and `border-2` would
  // shift every connector touching a highlighted card by a pixel. Rings and
  // shadows sit outside the box model.
  const cardClasses = [
    'group relative flex h-[52px] w-full min-w-[256px] max-w-[360px] items-stretch overflow-hidden rounded-md bg-white shadow-sm transition-shadow',
    borderClass,
    isOnHighlightedLice ? 'ring-2 ring-accent' : '',
    handleClick ? 'cursor-pointer hover:shadow-md' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const refCallback = React.useCallback(
    (el: HTMLDivElement | null) => {
      registerRef?.(slot.id, el);
    },
    [registerRef, slot.id],
  );

  return (
    // Outer wrapper holds the card + its pill row + the override button.
    // The width constraint moves here so the pill row tracks the card's
    // resolved width (it's a flex column — children stretch to the
    // wrapper's width which equals the card's).
    // `data-bracket-slot-id` is a render-neutral locator (used by the
    // personal-space bracket auto-focus + handy for tests); admin/public
    // rendering is unaffected.
    <div
      data-bracket-slot-id={slot.id}
      className={[
        'relative flex w-full min-w-[256px] max-w-[360px] flex-col gap-1.5',
        // Another piste's bout, on a bracket scoped to mine. Dimmed rather than
        // hidden: this tree is also the operator's REFERENCE for who won the
        // quarter-final feeding their semi, so the names and scores have to stay
        // readable. Opacity and not a border or a fill for the same reason the
        // lice highlight is a ring — see the note above `cardClasses`.
        liceScoped && !isOnHighlightedLice ? 'opacity-60' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div
        ref={refCallback}
        role={handleClick ? 'button' : undefined}
        tabIndex={handleClick ? 0 : undefined}
        onClick={handleClick}
        onKeyDown={
          handleClick
            ? (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                // The window this opens takes the focus: the same press would go on into its first link.
                e.preventDefault();
                handleClick();
              }
            : undefined
        }
        className={cardClasses}
      >
        {/* Stacked fighter rows. The two side colours render
            horizontally: each row owns a left stripe + tinted
            background driven by its sideColor (sourced from the
            tournament's scoring_config.display.sideColors).
            `min-w-0` lets this column shrink to the card so the
            FighterRow content truncates instead of overflowing the
            card's `overflow-hidden` box (which clipped the score). */}
        <div className="flex min-w-0 flex-1 flex-col">
          <FighterRow
            name={slot.redFighterName}
            club={slot.red?.kind === 'team' ? null : slot.redClubAbbrev}
            colour={slot.red?.colour ?? null}
            score={board.red}
            highlight={redWins}
            isYou={redIsYou}
            youLabel={youLabel}
            isCompleted={isCompleted}
            sideColor={redColor}
            slides={slideRed}
            stamped={stampRed}
          />
          <FighterRow
            name={slot.blueFighterName}
            club={slot.blue?.kind === 'team' ? null : slot.blueClubAbbrev}
            colour={slot.blue?.colour ?? null}
            score={board.blue}
            highlight={blueWins}
            isYou={blueIsYou}
            youLabel={youLabel}
            isCompleted={isCompleted}
            sideColor={blueColor}
            slides={slideBlue}
            stamped={stampBlue}
          />
        </div>
      </div>

      {/* Pills row sits BELOW the card (no overlap). The match code + the
          assigned-lice pill group on the left; the status pill stays right
          via justify-between. The left group (even when empty) keeps the
          status pill right-aligned when both code and lice are absent. */}
      <div className="flex items-center justify-between gap-1 px-1">
        {/* One line at the narrowest card (256px): the piste's name is what gives way. */}
        <div className="flex min-w-0 items-center gap-1">
          {roundCode && (
            <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-medium tracking-wide text-slate-50">
              {roundCode}
            </span>
          )}
          {slot.liceName && (
            <span
              title={t('common.bracket.lice', { name: slot.liceName })}
              className="min-w-0 truncate rounded-full border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600"
            >
              {slot.liceName}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${pill.cls}`}
          >
            {isLive && (
              <span className="h-1.5 w-1.5 motion-safe:animate-pulse rounded-full bg-amber-600" />
            )}
            {pill.label}
          </span>
          {/* 24px to press, in a row of 19: the margins keep the card's height, and so the connectors. */}
          {padHref && (
            <a
              href={padHref}
              className="-my-1 inline-flex h-6 items-center rounded-md border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              {t('common.bracket.score')}
              {roundCode && <span className="sr-only"> {roundCode}</span>}
            </a>
          )}
        </div>
      </div>

      {/* Referee band — hangs below the pill row when the bracket's fold/unfold
          toggle is on. Rendered in the wrapper (not the connector-measured card
          box), so the SVG connector endpoints are unaffected; BracketView widens
          the vertical pitch to make room. Mirrors the public Pool List footer. */}
      {showReferees && referees.length > 0 && (
        <ul className="flex flex-col gap-0.5 px-1">
          {referees.map((r, idx) => {
            const isMe =
              refereeSelfKeys?.has(refereeRowKey(slot.id, r.role, r.displayName)) ?? false;
            return (
              <li
                key={`${slot.id}-ref-${idx}`}
                className="flex items-center justify-between gap-2 text-[11px]"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${refStatusDot(r.status)}`}
                  />
                  <span
                    className={['truncate', isMe ? 'font-bold text-accent' : 'text-slate-600'].join(
                      ' ',
                    )}
                  >
                    {r.displayName}
                  </span>
                  {isMe && youLabel && (
                    <span className="shrink-0 rounded bg-accent px-1 py-px text-[11px] font-bold uppercase leading-none text-accent-foreground">
                      {youLabel}
                    </span>
                  )}
                </span>
                <SkillBadge
                  color={r.skillColor}
                  // The payload's own resolved label; the raw role id is the last
                  // resort, since `role` is a referee_skills.id and reads as gibberish.
                  label={r.roleLabel ?? r.role ?? t('common.bracket.referee')}
                />
              </li>
            );
          })}
        </ul>
      )}

      {onOverride && (
        <button
          type="button"
          aria-label={t('common.bracket.overrideSlot')}
          onClick={(e) => {
            e.stopPropagation();
            onOverride(slot.id);
          }}
          className="absolute -top-2 -right-2 flex h-5 w-5 items-center justify-center rounded-full border border-slate-300 bg-white text-[10px] text-slate-500 shadow-sm hover:text-slate-900"
        >
          ✎
        </button>
      )}
    </div>
  );
}

function FighterRow({
  name,
  club,
  colour,
  score,
  highlight,
  isYou = false,
  youLabel,
  isCompleted,
  sideColor,
  slides,
  stamped,
}: {
  name: string | null;
  club: string | null | undefined;
  /** A team's colour chip, drawn before its name; null for a Fighter. */
  colour: string | null;
  score: number | null;
  highlight: boolean;
  isYou?: boolean;
  youLabel?: string;
  isCompleted: boolean;
  sideColor: ColorToken;
  /** The name has just arrived on this side. */
  slides: boolean;
  /** The bout has just got this side as its winner. */
  stamped: boolean;
}) {
  const isTbd = name === null;
  // The row is now tinted with the side colour, so the winner chip
  // escalates to the solid accent + the ink that reads on it — otherwise the
  // tint-on-tint blends together and the winner doesn't read. Non-winner chips
  // get a translucent white pill so they sit cleanly on top of the row
  // tint without forcing a neutral slate background.
  const scoreChipClasses = isTbd
    ? 'bg-white/60 text-slate-300'
    : highlight
      ? `${accentClassFor(sideColor)} ${accentInkClassFor(sideColor)} font-bold`
      : isCompleted
        ? 'bg-white/70 text-slate-500'
        : 'bg-white/70 text-slate-600';

  // Each row owns its side's visual identity: a 3-px coloured stripe
  // on the left edge + a soft tint across the full row. Both classes
  // come from the same ColorToken (driven by the tournament's
  // scoring_config.display.sideColors) so changing colours in the
  // tournament settings ripples here automatically.
  const rowTintClass = isTbd ? '' : tintBgClassFor(sideColor);
  const stripeClass = isTbd ? 'bg-slate-200' : accentClassFor(sideColor);

  return (
    <div className={`flex h-[26px] min-w-0 flex-1 items-stretch ${rowTintClass}`}>
      <span aria-hidden="true" className={`w-[3px] shrink-0 ${stripeClass}`} />
      <div className="flex min-w-0 flex-1 items-center justify-between gap-1 pl-2 pr-2">
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {!isTbd && <TeamChip colour={colour} />}
          {/* Name takes priority for the row width (grows, truncates only as a
              last resort); the club yields first — capped + truncating — so a
              long club name no longer squeezes the fighter's name. */}
          <span
            title={name ?? undefined}
            className={[
              'min-w-0 flex-1 truncate text-xs',
              isYou
                ? 'font-bold text-accent'
                : isTbd
                  ? 'text-slate-400'
                  : highlight
                    ? 'font-semibold text-slate-900'
                    : isCompleted
                      ? 'text-slate-500'
                      : 'text-slate-700',
              slides ? 'motion-slide-in' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {name ?? '-'}
          </span>
          {isYou && youLabel && (
            <span className="shrink-0 rounded bg-accent px-1 py-px text-[11px] font-bold uppercase leading-none text-accent-foreground">
              {youLabel}
            </span>
          )}
          {club && !isTbd && (
            <span
              title={club}
              className="min-w-0 max-w-[40%] flex-none truncate rounded bg-white/70 px-1 py-px text-[10px] text-slate-500"
            >
              {club}
            </span>
          )}
        </span>
        <span
          className={[
            'w-9 shrink-0 rounded px-1 text-right font-mono text-xs tabular-nums',
            scoreChipClasses,
            stamped ? 'motion-stamp' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {score ?? '-'}
        </span>
      </div>
    </div>
  );
}

/**
 * The card's two numbers (slice 6 plan, call 37): a bracket is a list, not a live surface, so a
 * duel bout prints its duels won, any other its scores (`knownBoardOf`); a slot whose scores are
 * not both known keeps them as they are: a dash for each one missing.
 */
function cardBoard(slot: BracketSlotData): { red: number | null; blue: number | null } {
  return knownBoardOf(slot) ?? { red: slot.redScore, blue: slot.blueScore };
}

function winsThisRow(side: 'red' | 'blue', slot: BracketSlotData): boolean {
  return (
    resolveMatchWinner({
      status: 'completed', // the caller has already established this
      winnerSideId: slot.winnerSideId,
      redSideId: slot.redSideId,
      blueSideId: slot.blueSideId,
    }) === side
  );
}
