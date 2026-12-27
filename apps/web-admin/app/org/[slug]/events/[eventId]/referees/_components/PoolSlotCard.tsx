'use client';

/**
 * PoolSlotCard — one pool/bracket match as an assignment card: header
 * (tournament – pool, time, optional lice), one coloured band per role
 * slot (assign / unassign), then the member list.
 *
 * Extracted from the pools RefereesTab so the event-level Assignments
 * tab's timeslot grid can render the same card. Structurally typed and
 * generic over the slot type: each tab's own (richer) board types flow
 * through `onAssignClick` unchanged.
 */

import { localeToBcp47, type AppLocale } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { poolWithRound } from '@/lib/pool-round-label';
import { slotRoleName } from '@/lib/referee-role-name';
import { nameOrUnknown } from '@myclash/ui';
import type { RefereeReason, RefereeVerdict } from '@myclash/rulesets/scheduling/referee-checker';
import { emptyPlaceText } from '@myclash/rulesets/scheduling/referee-reason-text';
import type { AssignmentBoardMember } from '@myclash/types/pool-standings';
import type { PoolTier } from '@myclash/types/tournament-format';
import { RefereeReasons } from '@/components/RefereeReasons';
import { UncheckedFightersNotice } from '@/components/UncheckedFightersNotice';
import { assignmentChipClasses } from './assignment-chip-classes';
import { isIncomplete, isPlanned, type Place, type PlaceHolder } from './place-holders';

export interface PoolCardRoleSlot extends Place {
  slotIndex: number;
  displayName: string | null;
  role: string;
  assignment: {
    id: string;
    displayName: string;
    personId?: string | null;
    /** Engine preview not yet persisted — dashed "Proposed" styling. */
    isProposal?: boolean;
  } | null;
  missingReasons: string[];
}

export interface PoolCardPool<S extends PoolCardRoleSlot> {
  id: string;
  /** Absent on a real Pool, or 'pool'; a bracket bout and a Swiss round are units of the board too. */
  kind?: 'pool' | 'swiss' | 'bracket' | 'finals';
  name: string;
  /** A Pool's pool round (0313); none reads as round 1. */
  poolRound?: number;
  /** Its level in a round with levels (S2 part 3); null or absent otherwise. */
  poolTier?: PoolTier | null;
  tournamentName: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  /**
   * Set only when somebody who fights there is unchecked (the board's `uncheckedFighters`): a team's
   * Slot with no name, or a Fighter with no Global Person. A Pool of checked Fighters does not carry it.
   */
  uncheckedFighters?: true;
  /** The unit's bouts, voided ones left out. */
  boutCount: number;
  /**
   * Every bout has started: Assign, Unassign and Clear would each be refused (ruling 1068), so none
   * is offered, and the card says where the referee of one bout is corrected.
   */
  everyBoutStarted?: true;
  /** The board's seats (`AssignmentBoardMember`), as much of them as the card shows. */
  members: Array<
    Pick<AssignmentBoardMember, 'sideId' | 'registrationId' | 'personName' | 'clubLabel'>
  >;
  roleSlots: S[];
}

/** The one checker's verdict on the assigned referee of a slot (ADR-016). */
export interface PoolCardConflict {
  level: RefereeVerdict['level'];
  reasons: RefereeReason[];
}

export function PoolSlotCard<S extends PoolCardRoleSlot>({
  pool,
  liceName,
  isReadOnly,
  busy,
  skillNameById,
  skillColorById,
  onAssignClick,
  onUnassign,
  conflictFor,
  onClearPool,
  showLice = true,
  showUncheckedNotice = true,
}: {
  pool: PoolCardPool<S>;
  liceName: string | null;
  isReadOnly: boolean;
  busy: boolean;
  skillNameById: Map<string, string>;
  skillColorById: Map<string, string>;
  onAssignClick: (slot: S) => void;
  onUnassign: (assignmentId: string) => void;
  /** Scheduling conflict for the band's assignee — forces the band red
   *  and renders the reason line. Omitted on the pools tab. */
  conflictFor?: (personId: string) => PoolCardConflict | undefined;
  /** Renders a trash icon in the header that clears every assignment on
   *  this pool (behind the caller's confirm dialog). A real Pool only: the
   *  route takes a Pool's id, not a bracket bout's or a Swiss round's. */
  onClearPool?: () => void;
  /** The assignments timeslot grid hides the in-card lice line — the
   *  column header already carries it. */
  showLice?: boolean;
  /** Say on the card when its Fighters cannot be checked (rule 8). On by default, so a screen that
   *  assigns referees cannot forget it; the Pools page of a team Tournament says it once for the
   *  whole page instead, so its Referees tab turns it off. */
  showUncheckedNotice?: boolean;
}) {
  const { locale, t } = useI18n();
  // A team's seat has no Registration (the board's `boardSeat`).
  const teamPool = pool.members.some((m) => m.registrationId === null);
  // Most-important role first (slot 1 sits on top, then 2, then 3 …).
  const orderedSlots = [...pool.roleSlots].sort((a, b) => a.slotIndex - b.slotIndex);
  return (
    <div className="flex flex-col rounded-lg border border-border bg-surface p-4">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-foreground">
            {pool.tournamentName
              ? `${pool.tournamentName} – ${poolWithRound(pool.name, pool.poolRound, t, pool.poolTier)}`
              : poolWithRound(pool.name, pool.poolRound, t, pool.poolTier)}
          </p>
          {pool.scheduledStart && (
            <p className="text-xs text-muted">
              {formatHHMM(pool.scheduledStart, locale)}
              {pool.scheduledEnd && `–${formatHHMM(pool.scheduledEnd, locale)}`}
            </p>
          )}
          {showLice && liceName && (
            <p className="text-xs text-muted">
              {t('organizer.poolsPage.refereesLiceLabel').replace('{lice}', liceName)}
            </p>
          )}
        </div>
        {onClearPool && (pool.kind ?? 'pool') === 'pool' && !pool.everyBoutStarted && (
          <button
            type="button"
            onClick={onClearPool}
            disabled={isReadOnly || busy}
            aria-label={t('organizer.refereesPage.clearPool')}
            title={t('organizer.refereesPage.clearPool')}
            className="text-muted transition-colors hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4">
              <path
                fillRule="evenodd"
                d="M8.75 1A1.75 1.75 0 0 0 7 2.75V3.5H3.75a.75.75 0 0 0 0 1.5h.59l.812 11.366A2.25 2.25 0 0 0 7.398 18.5h5.204a2.25 2.25 0 0 0 2.245-2.134L15.66 5h.59a.75.75 0 0 0 0-1.5H13V2.75A1.75 1.75 0 0 0 11.25 1h-2.5zM8.5 2.75A.25.25 0 0 1 8.75 2.5h2.5a.25.25 0 0 1 .25.25V3.5h-3V2.75zM7.75 8a.75.75 0 0 1 .75.75v5.5a.75.75 0 0 1-1.5 0v-5.5A.75.75 0 0 1 7.75 8zm5 0a.75.75 0 0 1 .75.75v5.5a.75.75 0 0 1-1.5 0v-5.5a.75.75 0 0 1 .75-.75z"
                clipRule="evenodd"
              />
            </svg>
          </button>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">
          {t('organizer.refereesPage.refereesSection')}
        </p>
        {pool.everyBoutStarted && !isReadOnly && (
          <p className="text-xs text-muted">{t(STARTED_LINE[pool.kind ?? 'pool'])}</p>
        )}
        {showUncheckedNotice && pool.uncheckedFighters && <UncheckedFightersNotice compact />}
        {orderedSlots.map((slot) => {
          const conflicts = slot.holders.flatMap((holder) => {
            // The verdicts are on the duties as they are, not on a plan.
            const conflict = holder.isProposal ? undefined : conflictFor?.(holder.personId);
            return conflict ? [{ holder, ...conflict }] : [];
          });
          // Too late to fill it: an empty place is no error.
          const missing = slot.assignment || pool.everyBoutStarted ? [] : slot.missingReasons;
          return (
            <div
              key={`${slot.slotIndex}:${slot.role}`}
              className={[
                'rounded-md border px-3 py-2',
                assignmentChipClasses({
                  hasAssignment: !!slot.assignment,
                  // Red for Impossible only: an amber or confirmed reason is listed below.
                  isError: conflicts.some((c) => c.level === 'impossible') || missing.length > 0,
                  isProposal: slot.assignment?.isProposal ?? false,
                  skillColor: skillColorById.get(slot.role) ?? null,
                }),
              ].join(' ')}
            >
              <p className="text-[10px] font-semibold uppercase tracking-wider">
                {slotRoleName(slot, t, skillNameById)}
              </p>
              <div className="mt-1 flex items-center justify-between gap-2">
                <PlacePeople slot={slot} boutCount={pool.boutCount} />
                {!pool.everyBoutStarted && (
                  <PlaceActions
                    slot={slot}
                    boutCount={pool.boutCount}
                    disabled={isReadOnly || busy}
                    onAssignClick={onAssignClick}
                    onUnassign={onUnassign}
                  />
                )}
              </div>
              {conflicts.map(({ holder, reasons }) => (
                <p key={holder.personId} className="mt-1 text-xs font-medium">
                  {/* Whose reasons they are, when the place has several people. */}
                  {slot.holders.length > 1 &&
                    `${nameOrUnknown(holder.displayName, 'referee', t)} · `}
                  <RefereeReasons reasons={reasons} />
                </p>
              ))}
              {slot.leaving && (
                <p className="mt-1 text-xs">
                  {t('organizer.refereesPage.planLeaving', {
                    names: slot.leaving
                      .map((person) => nameOrUnknown(person.displayName, 'referee', t))
                      .join(', '),
                  })}
                </p>
              )}
              {missing.length > 0 && (
                <p className="mt-1 text-[10px] text-danger">
                  {missing.map((r) => emptyPlaceText(t, r)).join(', ')}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {pool.members.length > 0 && (
        <div className="mt-3 border-t border-border pt-3">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
            {t(
              teamPool
                ? 'organizer.refereesPage.teamsSection'
                : 'organizer.refereesPage.fightersSection',
            )}
          </p>
          <ul className="space-y-1">
            {pool.members.map((m) => (
              <li key={m.sideId} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-foreground-secondary">
                  {nameOrUnknown(m.personName, 'fighter', t)}
                </span>
                {m.clubLabel && (
                  <span className="shrink-0 rounded bg-border px-1.5 py-px text-[10px] text-foreground-secondary">
                    {m.clubLabel}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Where the referee of one bout is corrected, once every bout of the unit has started. */
const STARTED_LINE = {
  pool: 'organizer.refereeBoard.startedPool',
  swiss: 'organizer.refereeBoard.startedSwiss',
  bracket: 'organizer.refereeBoard.startedBracket',
  finals: 'organizer.refereeBoard.startedBracket',
} as const;

/**
 * Assign on a place that needs somebody, Unassign on one that has somebody. Neither while a plan on the
 * screen moves somebody here: what the card shows is not saved yet.
 */
function PlaceActions<S extends PoolCardRoleSlot>({
  slot,
  boutCount,
  disabled,
  onAssignClick,
  onUnassign,
}: {
  slot: S;
  boutCount: number;
  disabled: boolean;
  onAssignClick: (slot: S) => void;
  onUnassign: (assignmentId: string) => void;
}) {
  const { t } = useI18n();
  const { assignment } = slot;
  if (isPlanned(slot)) return null;
  return (
    <div className="flex shrink-0 items-center gap-2">
      {(!assignment || isIncomplete(slot, boutCount)) && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onAssignClick(slot)}
          className="rounded border border-border px-2 py-0.5 text-xs hover:bg-background disabled:opacity-50"
        >
          {t('organizer.poolsPage.refereesAssign')}
        </button>
      )}
      {assignment && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onUnassign(assignment.id)}
          className="text-xs text-danger hover:text-danger-hover disabled:opacity-50"
        >
          {t('organizer.poolsPage.refereesUnassign')}
        </button>
      )}
    </div>
  );
}

/**
 * Who is in the place: nobody, or everybody who holds it, with a mark on whom a plan on the screen
 * would put there. How many of the unit's bouts is said when it is not all of them by one person:
 * "Marc Blanc 7 of 10 bouts".
 */
function PlacePeople({ slot, boutCount }: { slot: PoolCardRoleSlot; boutCount: number }) {
  const { t } = useI18n();
  if (!slot.assignment) {
    return <p className="text-sm">{t('organizer.poolsPage.refereesUnassigned')}</p>;
  }
  const shared = slot.holders.length > 1 || isIncomplete(slot, boutCount);
  return (
    <ul className="min-w-0">
      {slot.holders.map((holder) => (
        <li key={holder.personId} className="text-sm font-medium">
          {nameOrUnknown(holder.displayName, 'referee', t)}
          {shared && <BoutsHeld holder={holder} boutCount={boutCount} />}
          {holder.isProposal && (
            <span className="ml-1.5 inline-flex items-center rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-700">
              {t('organizer.refereesPage.proposedTag')}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** On how many of the unit's bouts one of several is: "7 of 10 bouts". */
function BoutsHeld({ holder, boutCount }: { holder: PlaceHolder; boutCount: number }) {
  const { t } = useI18n();
  return (
    <span className="ml-1.5 text-xs font-normal tabular-nums">
      {holder.bouts === 1
        ? t('organizer.refereeBoard.boutsHeldOne', { total: String(boutCount) })
        : t('organizer.refereeBoard.boutsHeld', {
            held: String(holder.bouts),
            total: String(boutCount),
          })}
    </span>
  );
}

function formatHHMM(iso: string, locale: AppLocale): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(localeToBcp47(locale), { hour: '2-digit', minute: '2-digit' });
}
