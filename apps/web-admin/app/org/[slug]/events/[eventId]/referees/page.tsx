'use client';

/**
 * Referee admin — T-906 (rework)
 * Route: /org/[slug]/events/[eventId]/referees
 *
 * Dynamic skill columns, per-row availability toggles, assignment summary.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { EventCrumb, OrgCrumb } from '@/components/Crumbs';
import {
  ConfirmDialog,
  Modal,
  SkillBadge,
  nameOrUnknown,
  tintBgClassFor,
  useToast,
  statusLabel,
} from '@myclash/ui';

import { DEFAULT_EVENT_TIMEZONE, addDays } from '@myclash/time';
import { eachDay, initialDay } from '@myclash/schedule-core';
import { blockTint, resolveBlockAccent } from '@myclash/types';
import type { CapacityWarning } from '@myclash/types';
import type { AssignmentBoardMember } from '@myclash/types/pool-standings';
import {
  assignFailureText,
  lockRefusal,
  takenOffNote,
  type LockRefusedDuty,
  type PickerReason,
  type RefereeConflictEntry,
  type TakenOff,
} from '@/lib/referee-reasons';
import { BoardCandidatePicker } from './_components/BoardCandidatePicker';
import { postAssignment, type AssignAnswer, type AssignPick } from './_components/assign-referee';
import { useI18n } from '@myclash/next-i18n/client';
import { displayName, type StoredBlockName } from '@/lib/block-name';
import { useEventStatus } from '../_hooks/useEventStatus';
import { ReadFailed } from '@/components/ReadFailed';
import { SkillCatalog } from './_components/SkillCatalog';
import { StaffingTab } from './_components/StaffingTab';
import { AssignmentDiagnosticsPanel } from './_components/AssignmentDiagnosticsPanel';
import type { RuleSettings } from './_components/RefereeRulesFooter';
import { PoolSlotCard } from './_components/PoolSlotCard';
import { countPlaces, type PlaceHolder } from './_components/place-holders';
import { LockRefusal } from './_components/LockRefusal';
import { requestLock } from './_components/lock-assignments';
import { NoTimeYet } from './_components/NoTimeYet';
import { UncheckedInstructorsNotice } from '@/components/UncheckedFightersNotice';
import { groupPoolsByTimeslot } from './_components/group-pools-by-timeslot';
import { NO_LICE, liceColumnsFor } from './_components/timeslot-lice-columns';
import {
  eventDayIsosFor,
  filterBoardPools,
  tournamentsForDay,
} from './_components/filter-board-pools';
import { formatDayShort, slotHeading } from './_components/day-label';
import { AssignmentFilters } from './_components/AssignmentFilters';
import {
  PoolTimelineGrid,
  type TimelineBreak,
  type TimelinePool,
} from '../pools/_tabs/_components/PoolTimelineGrid';
import { AvailabilityChips } from './_components/AvailabilityChips';
import { DayAvailability } from './_components/DayAvailability';
import { daysBody, type DayTick } from './_components/day-window';
import { countQualifiedBySkill } from './count-qualified-by-skill';
import { programmeBlockStart } from './_components/programme-block-instant';
import { apiRequest, failureMessage, type ApiResult } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';

// ── Types ─────────────────────────────────────────────────────────────────────

interface RefereeSkill {
  id: string;
  eventId: string | null;
  name: string;
  color: string;
  isSystem: boolean;
  sortOrder: number;
  /** R4: optional tooltip / subtitle. */
  description?: string;
  /** Slice 6: per-event hidden flag. Hidden skills disappear from list
   *  columns and the role picker; existing qualifications are inert. */
  isHidden?: boolean;
}

interface EventRefereeRow {
  /** Post-0063: canonical identity (= global_persons.id). */
  personId: string;
  /** Derived from global_persons.claimed_by_user_id — nullable for unclaimed. */
  userId: string | null;
  /** True when the person hasn't claimed an account (userId === null). */
  unclaimed: boolean;
  displayName: string;
  clubLabel: string | null;
  qualifications: Array<{ skillId: string; rating: number | null }>;
  /** Ticked Tournaments, as stored. Empty = every Tournament (ruling 145). */
  tournamentIds: string[];
  /** Ticked days with their from–to, as stored. Empty = every day. */
  days: DayTick[];
  assignments: Array<{ tournamentId: string; tournamentName: string; matchCount: number }>;
  totalMatchCount: number;
}

// qual id lookup: key = `${personId}:${skillId}` → qualId
type RefereeWorkspaceTab = 'referees' | 'qualifications' | 'staffing' | 'assignments';
/**
 * `AssignmentRole` was a hard-coded enum (the 3 legacy roles); R2 of the
 * staffing overhaul loosens it to any `referee_skills.id` string so the
 * board can carry custom slots. `refereeRoleName` words any of them.
 */
type AssignmentRole = string;

interface AssignmentBoardCandidate {
  /** Post-0063: canonical identity (= global_persons.id). */
  personId: string;
  /** Derived from global_persons.claimed_by_user_id (display only). */
  userId: string | null;
  displayName: string;
  clubLabel: string | null;
  qualifications: Array<{ role: AssignmentRole; rating: number | null }>;
}

interface AssignmentBoardRoleSlot {
  /** R2: new fields from the resolver. */
  slotIndex: number;
  displayName: string | null;
  allowedSkillIds: string[];
  /** Primary skill_id (= allowedSkillIds[0]); kept for legacy compatibility. */
  role: AssignmentRole;
  assignment: {
    id: string;
    /** Derived display field; null for unclaimed referees. */
    userId: string | null;
    personId: string;
    displayName: string;
    status: string;
    autoAssigned: boolean;
    /**
     * True when the chip is from the engine but not yet persisted —
     * the operator hasn't clicked Apply. Renders with the dashed
     * "Proposed" style.
     */
    isProposal: boolean;
  } | null;
  holders: PlaceHolder[];
  boutsHeld: number;
  missingReasons: string[];
  /** Sorted by the one checker's verdict (ADR-016). */
  candidates: {
    recommended: PickerCandidate[];
    warning: Array<PickerCandidate & { reasons: PickerReason[] }>;
    blocked: Array<PickerCandidate & { reasons: PickerReason[] }>;
  };
}

/** A candidate as the picker lists them for one slot: their bouts on the slot's day (ADR-019). */
type PickerCandidate = AssignmentBoardCandidate & { boutsThatDay: number | null };

interface AssignmentBoardPool {
  id: string;
  name: string;
  tournamentId: string;
  tournamentName: string;
  liceId: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  /** R4: 'pool' (default) | 'bracket' | 'finals'. */
  kind?: 'pool' | 'swiss' | 'bracket' | 'finals';
  /**
   * Present when kind !== 'pool': the match ids this unit wraps. One for a
   * bracket/finals card, every bout of the (round × piste) for a Swiss card.
   */
  matchIds?: string[];
  /** True when rule 8 cannot check somebody who fights there: its card says so. */
  uncheckedFighters?: true;
  /** The unit's bouts, voided ones left out. */
  boutCount: number;
  /** Every bout has started: its card offers no change (ruling 1068). */
  everyBoutStarted?: true;
  members: AssignmentBoardMember[];
  roleSlots: AssignmentBoardRoleSlot[];
}

interface AssignmentBoard {
  roles: AssignmentRole[];
  pools: AssignmentBoardPool[];
  unscheduledPools: AssignmentBoardPool[];
  timeZone: string;
  candidates: AssignmentBoardCandidate[];
  missingSlots: Array<{
    poolId: string;
    poolName: string;
    role: AssignmentRole;
    reasons: string[];
  }>;
  locked: boolean;
  /** After an assignment through the lock: how many could not be told. */
  notTold?: number;
  conflicts: RefereeConflictEntry[];
  capacityWarnings: CapacityWarning[];
  deadEndSlots: Array<{ poolId: string; poolName: string; role: string }>;
  uncheckedInstructors?: string[];
  /** A preview only: Apply writes the plan `key` names, or nothing. */
  plan?: { key: string; changes: boolean };
}

type QualIdMap = Map<string, string>;

// ── Sub-components ────────────────────────────────────────────────────────────

function StarRating({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
}) {
  const { t } = useI18n();

  return (
    <div className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          onClick={() => onChange(value === star ? null : star)}
          className={[
            'text-lg leading-none transition-colors',
            // gold-text clears the WCAG 1.4.11 3:1 floor for non-text glyphs;
            // plain --color-gold sits at 2.06:1 on light.
            (value ?? 0) >= star ? 'text-gold-text' : 'text-muted',
          ].join(' ')}
          title={t('organizer.refereesPage.ratingTooltip', { star })}
        >
          ★
        </button>
      ))}
    </div>
  );
}

// ── Color token list for the skill modal ─────────────────────────────────────

const COLOR_OPTIONS: string[] = [
  'red',
  'blue',
  'green',
  'purple',
  'orange',
  'amber',
  'teal',
  'yellow',
  'violet',
  'slate',
  'gold',
  'silver',
  'bronze',
  'black',
  'white',
];

// ── Skill modal ───────────────────────────────────────────────────────────────

interface SkillModalProps {
  mode: 'add' | 'edit';
  /** R4: optional description carried through edit. */
  initial?: { name: string; color: string; description?: string };
  skillId?: string;
  /** R4: when editing a system skill, name/colour are read-only. */
  isSystem?: boolean;
  eventId: string;
  apiUrl: string;
  onClose: () => void;
  onSaved: () => void;
  onDeleted?: () => void;
}

function SkillModal({
  mode,
  initial,
  skillId,
  isSystem,
  eventId,
  apiUrl,
  onClose,
  onSaved,
  onDeleted,
}: SkillModalProps) {
  const { t } = useI18n();

  const [name, setName] = useState(initial?.name ?? '');
  const [color, setColor] = useState(initial?.color ?? 'blue');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (!name.trim()) {
      setError(t('organizer.refereesPage.skillNameRequired'));
      return;
    }
    setSaving(true);
    setError(null);

    try {
      let r: ApiResult<unknown>;
      if (mode === 'add') {
        r = await apiRequest(apiUrl, `/api/v1/events/${eventId}/referee-skills`, {
          method: 'POST',
          body: { name: name.trim(), color, description: description.trim() },
        });
      } else {
        // R4: on system skills only send description (name/colour are
        // read-only at the backend); on custom skills send everything.
        const payload: Record<string, string> = { description: description.trim() };
        if (!isSystem) {
          payload['name'] = name.trim();
          payload['color'] = color;
        }
        r = await apiRequest(apiUrl, `/api/v1/referee-skills/${skillId}`, {
          method: 'PATCH',
          body: payload,
        });
      }

      if (!r.ok) {
        // Surface the backend reason rather than swallowing it behind a
        // generic toast — the cause (auth role, DB column, validation) is
        // otherwise impossible to diagnose from the UI alone. The network
        // case used to reach this through a `catch`, and now comes back as a
        // sentence in the reader's own language.
        setError(failureMessage(r, t, t('organizer.refereesPage.skillSaveFailed')));
        return;
      }

      onSaved();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!skillId) return;
    setDeleting(true);
    setError(null);

    try {
      const r = await apiRequest(apiUrl, `/api/v1/referee-skills/${skillId}`, {
        method: 'DELETE',
      });

      // NOT the server's sentence: the count is pulled out of it and put into
      // a localized one, because "3 active qualification(s) still reference it"
      // is the half a French organiser cannot read.
      if (!r.ok && r.kind === 'http' && r.status === 409) {
        const match = /(\d+)\s+active/.exec(r.detail ?? '');
        const count = match ? parseInt(match[1] ?? '0', 10) : null;
        setError(
          count !== null && count > 0
            ? t('organizer.refereesPage.skillDeleteConflict', { count })
            : t('organizer.refereesPage.skillDeleteInUse'),
        );
        return;
      }

      if (!r.ok) {
        setError(failureMessage(r, t, t('organizer.refereesPage.skillDeleteFailed')));
        return;
      }

      onDeleted?.();
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      busy={saving || deleting}
      size="md"
      title={
        mode === 'add'
          ? t('organizer.refereesPage.addCustomSkill')
          : t('organizer.refereesPage.editSkill')
      }
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <div>
            {mode === 'edit' && (
              <button
                onClick={() => void handleDelete()}
                disabled={deleting || saving}
                className="text-sm text-danger hover:text-danger-hover border border-danger/30 rounded-lg px-3 py-1.5 disabled:opacity-50"
              >
                {deleting
                  ? t('organizer.refereesPage.deleting')
                  : t('organizer.refereesPage.deleteSkill')}
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              disabled={saving || deleting}
              className="text-sm text-foreground-secondary border border-border rounded-lg px-4 py-1.5 hover:bg-background disabled:opacity-50"
            >
              {t('organizer.refereesPage.cancel')}
            </button>
            <button
              onClick={() => void handleSave()}
              disabled={saving || deleting || !name.trim()}
              className="text-sm text-accent-foreground bg-accent hover:bg-accent-hover rounded-lg px-4 py-1.5 disabled:opacity-50"
            >
              {saving ? t('organizer.refereesPage.saving') : t('organizer.refereesPage.save')}
            </button>
          </div>
        </div>
      }
    >
      {error && (
        <div className="mb-3 text-sm text-danger bg-danger/10 border border-danger/30 rounded px-3 py-2">
          {error}
        </div>
      )}

      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-foreground-secondary mb-1">
            {t('organizer.refereesPage.skillName')}
          </label>
          <input
            aria-label={t('organizer.refereesPage.skillName')}
            type="text"
            value={name}
            disabled={isSystem}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 ring-accent disabled:bg-background disabled:text-muted"
            placeholder={t('organizer.refereesPage.skillNamePlaceholder')}
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-foreground-secondary mb-1">
            {t('organizer.refereesPage.skillColor')}
          </label>
          <select
            value={color}
            disabled={isSystem}
            onChange={(e) => setColor(e.target.value)}
            className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 ring-accent disabled:bg-background disabled:text-muted"
          >
            {COLOR_OPTIONS.map((c) => (
              <option key={c} value={c}>
                {statusLabel('color', c, t)}
              </option>
            ))}
          </select>
          <div className="mt-1">
            <SkillBadge
              color={color}
              label={name || t('organizer.refereesPage.preview')}
              size="sm"
            />
          </div>
        </div>

        {/* R4: optional free-text description. Editable on both system
            and custom skills — surfaces as a tooltip + subtitle in
            the catalog. */}
        <div>
          <label className="block text-sm font-medium text-foreground-secondary mb-1">
            {t('organizer.refereesPage.skillDescription')}
          </label>
          <textarea
            aria-label={t('organizer.refereesPage.skillDescription')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={500}
            rows={3}
            className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 ring-accent"
            placeholder={t('organizer.refereesPage.skillDescriptionPlaceholder')}
          />
        </div>
      </div>
    </Modal>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

function AssignmentsTab({
  eventId,
  apiUrl,
  isReadOnly,
  skillNameById,
  skillColorById,
}: {
  eventId: string;
  apiUrl: string;
  isReadOnly: boolean;
  /**
   * Resolves a slot's role (a skill id) back to the operator-typed name.
   * Falls back through refereeRoleName() if missing — see the rule documented
   * in feedback_no_raw_ids_in_ui.md.
   */
  skillNameById: Map<string, string>;
  /** Per-skill colour token for the chip tint (see assignment-chip-classes). */
  skillColorById: Map<string, string>;
}) {
  const { locale, t } = useI18n();
  const [board, setBoard] = useState<AssignmentBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [locking, setLocking] = useState(false);
  // The duties that refused the lock (ADR-019), until reassigned or sent anyway.
  const [lockRefused, setLockRefused] = useState<LockRefusedDuty[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What the last take-off left on bouts that have started (ruling 1068).
  const [note, setNote] = useState<string | null>(null);
  // A plan on the screen that moves somebody, not yet saved. Drives the visibility of
  // Apply + Clear preview.
  const plan = board?.plan?.changes ? board.plan : null;
  // The checker's verdicts keyed by `${unitId}|${personId}` so a role cell can show the
  // assigned referee's reasons: red when Impossible, amber when Discouraged, grey when
  // confirmed over (ruling 135).
  const conflictByKey = useMemo(() => {
    const m = new Map<string, RefereeConflictEntry>();
    for (const c of board?.conflicts ?? []) m.set(`${c.unitId}|${c.personId}`, c);
    return m;
  }, [board]);
  // A reason the organiser confirmed over is listed, and no longer a warning.
  const conflictsToAct = (board?.conflicts ?? []).filter((c) => c.level !== 'fine').length;
  const [picker, setPicker] = useState<{
    pool: AssignmentBoardPool;
    slot: AssignmentBoardRoleSlot;
  } | null>(null);
  // pool.liceId is already populated by the assignment-board backend
  // (derived from matches[0].lice_id). The lice's human name lives on
  // the lices table; fetch the list once and build an id → name map so
  // the pool rows can render the operator-typed label.
  const [liceNameById, setLiceNameById] = useState<Map<string, string>>(() => new Map());
  // ConfirmDialog state — replaces the native window.confirm() prompts
  // so the destructive flows use the app's styled dialog (matches the
  // rest of admin).
  const [pendingClearAll, setPendingClearAll] = useState(false);
  const [pendingClearPool, setPendingClearPool] = useState<{ id: string; name: string } | null>(
    null,
  );
  // Unscheduled pool whose full card is expanded under the timeline
  // (clicking its chip toggles it; one at a time).
  const [expandedPoolId, setExpandedPoolId] = useState<string | null>(null);
  // Programme blocks (breaks / admin / workshop — NOT the competition runs,
  // which are the pool/bracket cards) so the timeline shows the day's shape.
  const [programmeBlocks, setProgrammeBlocks] = useState<
    Array<{
      id: string;
      dayIndex: number;
      blockType: string;
      /** Typed, or null: named at display (ruling 85), with its kind. */
      label: string | null;
      nameKind?: StoredBlockName['nameKind'];
      startTime: string;
      endTime: string;
      colorHex: string | null;
    }>
  >([]);
  // The event's own date span. The day filter's chip list is derived from it
  // AND from where the board's units really sit — see eventDayIsos below.
  const [eventStartDateIso, setEventStartDateIso] = useState<string | null>(null);
  const [eventEndDateIso, setEventEndDateIso] = useState<string | null>(null);
  /** The clock the day filter is measured on — see the pool filter below. */
  const [eventTz, setEventTz] = useState<string>(DEFAULT_EVENT_TIMEZONE);
  const [selectedDayIso, setSelectedDayIso] = useState<string | null>(null);
  const dayPicked = useRef(false);
  /**
   * Tournament filter. `null` means "untouched", which resolves to every
   * tournament the selected day has — so the default needs no effect to set
   * it, and picking a day just resets this back to null. An explicit array
   * (including an EMPTY one, which shows nothing) means the operator chose.
   */
  const [tournamentSelection, setTournamentSelection] = useState<string[] | null>(null);
  // Drag-drop: ref holds the dragged pool (no re-render); state highlights
  // the hovered drop cell.
  const dragPool = useRef<{
    id: string;
    matchIds: string[];
    liceId: string | null;
    scheduledStart: string | null;
  } | null>(null);
  const [dragOverCell, setDragOverCell] = useState<{ blockStart: string; liceId: string } | null>(
    null,
  );

  // Timeslot blocks + lice columns for the "by time slot" card grid.
  // The lice column order mirrors the /lices fetch order (sort_order) —
  // liceNameById is built by insertion, so its key order carries it.
  const allBoardPools = useMemo(
    () => (board ? [...board.pools, ...board.unscheduledPools] : []),
    [board],
  );
  // The day chips. The union with the board matters: a unit scheduled outside
  // the event's own dates used to be reachable only under "All days", because
  // the chips came from the event record and the cards came from the board.
  const eventDayIsos = useMemo(
    () => eventDayIsosFor(eventStartDateIso, eventEndDateIso, allBoardPools, eventTz),
    [eventStartDateIso, eventEndDateIso, allBoardPools, eventTz],
  );
  // The tournaments the day filter currently offers, and the ids actually in
  // force — see `tournamentSelection` for why null resolves to "all of them".
  const tournamentOptions = useMemo(
    () => tournamentsForDay(allBoardPools, selectedDayIso, eventTz),
    [allBoardPools, selectedDayIso, eventTz],
  );
  const selectedTournamentIds = useMemo(
    () => tournamentSelection ?? tournamentOptions.map((option) => option.id),
    [tournamentSelection, tournamentOptions],
  );
  // Day + tournament filter, scoping the timeline AND the by-timeslot grid
  // below it. The day is measured on the event's clock, never the browser's:
  // `scheduledStart` is a real UTC instant, and the programme-block rows beside
  // these are built from a day INDEX, so on an event west of UTC a `slice(0,10)`
  // made the two halves of one filter disagree about which day they were on.
  // Unscheduled pools (null start) only appear under "All days".
  const visibleBoardPools = useMemo(
    () =>
      filterBoardPools(allBoardPools, {
        dayIso: selectedDayIso,
        tz: eventTz,
        tournamentIds: selectedTournamentIds,
      }),
    [allBoardPools, selectedDayIso, eventTz, selectedTournamentIds],
  );
  const { blocks: timeslotBlocks, unscheduled: unscheduledBoardPools } = useMemo(
    () => groupPoolsByTimeslot(visibleBoardPools),
    [visibleBoardPools],
  );
  const liceColumns = useMemo(
    () => liceColumnsFor(timeslotBlocks, [...liceNameById.keys()]),
    [timeslotBlocks, liceNameById],
  );
  const timelinePools = useMemo<TimelinePool[]>(
    () =>
      visibleBoardPools.map((p) => ({
        id: p.id,
        name: p.name,
        tournamentId: p.tournamentId,
        tournamentName: p.tournamentName,
        scheduledStart: p.scheduledStart,
        scheduledEnd: p.scheduledEnd,
        liceName: p.liceId ? (liceNameById.get(p.liceId) ?? null) : null,
        filledSlotCount: countPlaces(p).filled,
        totalSlotCount: countPlaces(p).total,
      })),
    [visibleBoardPools, liceNameById],
  );
  // Non-competition programme blocks placed on the same epoch as pools, so
  // they interleave with the timeslot rows; filtered to the selected day.
  const breakItems = useMemo(() => {
    if (!eventStartDateIso) return [];
    return programmeBlocks
      .flatMap((b) => {
        // The block's HH:MM is on the Event's clock; the day is its own Event day.
        const start = programmeBlockStart(b, eventStartDateIso, eventTz);
        if (!start) return [];
        return [
          {
            id: b.id,
            startIso: start.startIso,
            startMs: new Date(start.startIso).getTime(),
            dayIso: start.day,
            // Named here, in the reader's language (S4, ruling 85): the API may send no label.
            label: `${displayName(b as StoredBlockName, t)} (${b.startTime}–${b.endTime})`,
            kind: b.blockType,
            colorHex: b.colorHex,
          },
        ];
      })
      .filter((it) => (selectedDayIso ? it.dayIso === selectedDayIso : true))
      .sort((a, b) => a.startMs - b.startMs);
  }, [programmeBlocks, eventStartDateIso, eventTz, selectedDayIso, t]);
  const timelineBreaks = useMemo<TimelineBreak[]>(
    () =>
      breakItems.map((b) => ({
        startIso: b.startIso,
        label: b.label,
        kind: b.kind,
        colorHex: b.colorHex,
      })),
    [breakItems],
  );
  const expandedPool = useMemo(
    () => unscheduledBoardPools.find((p) => p.id === expandedPoolId) ?? null,
    [unscheduledBoardPools, expandedPoolId],
  );

  // Picking a day drops any tournament choice made on the previous one: a
  // tournament hidden on Saturday must not open Sunday already hidden. Done
  // here rather than in an effect — react-hooks/set-state-in-effect is an
  // error in this app.
  function handleSelectDay(iso: string | null) {
    dayPicked.current = true;
    setSelectedDayIso(iso);
    setTournamentSelection(null);
  }

  // Toggling materialises the effective list first, so the first click off
  // "all" keeps every other tournament on.
  function handleToggleTournament(id: string) {
    setTournamentSelection(
      selectedTournamentIds.includes(id)
        ? selectedTournamentIds.filter((current) => current !== id)
        : [...selectedTournamentIds, id],
    );
  }

  // Timeline chip click: unscheduled chips toggle their expanded card;
  // scheduled chips jump to their timeslot section.
  function handleChipClick(chip: TimelinePool) {
    if (!chip.scheduledStart) {
      setExpandedPoolId((prev) => (prev === chip.id ? null : chip.id));
      return;
    }
    const block = timeslotBlocks.find((b) => b.pools.some((p) => p.id === chip.id));
    if (block) {
      document
        .getElementById(`timeslot-${block.startTime}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  // Drag-drop a pool card onto a (timeslot row × lice column) cell: move the
  // whole card to that lice + start time. Three shapes:
  //   - real pool          → POST /pools/:id/reschedule (shifts all its matches)
  //   - bracket/finals     → PATCH /matches/:id/schedule (exactly one match)
  //   - Swiss round×piste  → POST /programme/schedule-group, mode 'pool'
  //     (several bouts, no `pools` row to reschedule). That endpoint already
  //     means "keep this group on one lice, appended after what's there", which
  //     is exactly the Swiss unit's semantics — no Swiss-specific route needed.
  /** The one request that moves the dragged card, per its shape. */
  function postPoolMove(
    dragged: NonNullable<typeof dragPool.current>,
    liceId: string | null,
    blockStartIso: string,
  ): Promise<ApiResult<unknown>> {
    if (dragged.matchIds.length > 1) {
      return apiRequest(apiUrl, `/api/v1/events/${eventId}/programme/schedule-group`, {
        method: 'POST',
        body: {
          matchIds: dragged.matchIds,
          liceIds: [liceId],
          startTime: blockStartIso,
          mode: 'pool',
          // Dropped by hand: Generate leaves it there (ruling 1852).
          pinned: true,
        },
      });
    }
    const singleMatchId = dragged.matchIds[0];
    if (singleMatchId) {
      return apiRequest(apiUrl, `/api/v1/matches/${singleMatchId}/schedule`, {
        method: 'PATCH',
        body: { liceId, scheduledAt: blockStartIso },
      });
    }
    return apiRequest(apiUrl, `/api/v1/pools/${dragged.id}/reschedule`, {
      method: 'POST',
      body: { liceId, startAtIso: blockStartIso },
    });
  }

  async function handlePoolDrop(targetLiceId: string, blockStartIso: string) {
    const dragged = dragPool.current;
    dragPool.current = null;
    setDragOverCell(null);
    if (!dragged || isReadOnly || board?.locked) return;
    const liceId = targetLiceId === NO_LICE ? null : targetLiceId;
    if ((dragged.liceId ?? null) === liceId && dragged.scheduledStart === blockStartIso) return;
    // schedule-group needs a target lice; there is no "unschedule" through it.
    if (dragged.matchIds.length > 1 && liceId === null) return;
    setRunning(true);
    setError(null);
    try {
      const r = await postPoolMove(dragged, liceId, blockStartIso);
      // Rollback IS a refetch, on the refused path as much as the accepted one:
      // the card is already drawn where the operator dropped it.
      await loadBoard();
      // After the read, which clears the line: said before it, a refused drop only jumped back.
      if (!r.ok) {
        setError(failureMessage(r, t, t('organizer.refereesPage.assignmentLoadFailed')));
      }
    } finally {
      setRunning(false);
    }
  }

  async function loadBoard(signal?: AbortSignal) {
    setLoading(true);
    setError(null);
    const r = await apiRequest<AssignmentBoard>(
      apiUrl,
      `/api/v1/events/${eventId}/referee-assignment-board`,
      signal ? { signal } : {},
    );
    // The workspace unmounted, or moved to another event. A newer load owns
    // the spinner now.
    if (!r.ok && r.kind === 'aborted') return;
    setLoading(false);
    if (!r.ok) {
      setError(failureMessage(r, t, t('organizer.refereesPage.assignmentLoadFailed')));
      return;
    }
    setBoard(r.data);
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadBoard(controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the event/API changes; loadBoard identity is stable for these deps
  }, [eventId, apiUrl]);

  // Fetch the lice list once for id → name resolution in the table.
  // Quietly tolerates errors — the column just shows "—" if the
  // endpoint is unavailable.
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Array<{ id: string; name: string }>>(
      apiUrl,
      `/api/v1/events/${eventId}/lices`,
      { signal: controller.signal },
    ).then((r) => {
      if (!r.ok) return;
      setLiceNameById(new Map(r.data.map((lice) => [lice.id, lice.name])));
    });
    return () => controller.abort();
  }, [eventId, apiUrl]);

  // Event days (for the day filter + day labels) + programme blocks (breaks,
  // admin, workshop) so the timeline mirrors the day's shape. Both tolerate
  // errors quietly — the views just render without days / without breaks.
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<{
      start_date: string;
      end_date?: string | null;
      timezone?: string | null;
    }>(apiUrl, `/api/v1/events/${eventId}`, { signal: controller.signal }).then((r) => {
      if (!r.ok) return;
      const timeZone = r.data.timezone ?? DEFAULT_EVENT_TIMEZONE;
      setEventStartDateIso(r.data.start_date ?? null);
      setEventEndDateIso(r.data.end_date ?? null);
      setEventTz(timeZone);
      // Today when the Event runs today (O6), else "All days". A day picked meanwhile, "All
      // days" too, stays: null alone cannot tell it from "not picked yet". A one-day Event has no
      // day chips: on "today", nothing would bring back its Pools with no time.
      const days = eachDay(r.data.start_date, r.data.end_date);
      const today = initialDay(days, timeZone, new Date().toISOString());
      if (!dayPicked.current) setSelectedDayIso(days.length > 1 ? today : null);
    });
    return () => controller.abort();
  }, [eventId, apiUrl]);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<
      Array<{
        id: string;
        dayIndex: number;
        blockType: string;
        label: string | null;
        nameKind?: StoredBlockName['nameKind'];
        startTime: string;
        endTime: string;
        colorHex: string | null;
      }>
    >(apiUrl, `/api/v1/events/${eventId}/programme`, { signal: controller.signal }).then((r) => {
      if (!r.ok) return;
      // Competition blocks are the pool/bracket runs already shown as
      // cards; keep only the surrounding non-competition blocks.
      setProgrammeBlocks(r.data.filter((b) => b.blockType !== 'competition'));
    });
    return () => controller.abort();
  }, [eventId, apiUrl]);

  // Per-rule settings (health panel checkboxes and ADR-019's two numbers) — persisted in
  // the event's pool-assignment-settings; the board re-loads after a change so conflicts /
  // candidate blocking re-evaluate against the new rule set.
  const [ruleSettings, setRuleSettings] = useState<RuleSettings | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Partial<RuleSettings>>(
      apiUrl,
      `/api/v1/events/${eventId}/pool-assignment-settings`,
      { signal: controller.signal },
    ).then((r) => {
      if (!r.ok) return;
      const s = r.data;
      setRuleSettings({
        enableOwnPoolRule: s.enableOwnPoolRule ?? true,
        enableOwnPoolSpanRule: s.enableOwnPoolSpanRule ?? true,
        enableTwoRolesRule: s.enableTwoRolesRule ?? true,
        workshopConflictWarning: s.workshopConflictWarning ?? true,
        enforceRefereeNoBackToBack: s.enforceRefereeNoBackToBack ?? true,
        enableCapacityRule: s.enableCapacityRule ?? true,
        refereeRestMinSlots: s.refereeRestMinSlots ?? 1,
        maxBoutsPerDay: s.maxBoutsPerDay ?? 0,
      });
    });
    return () => controller.abort();
  }, [eventId, apiUrl]);

  async function changeRule<K extends keyof RuleSettings>(key: K, value: RuleSettings[K]) {
    const prev = ruleSettings;
    setRuleSettings((cur) => (cur ? { ...cur, [key]: value } : cur));
    const r = await apiRequest(apiUrl, `/api/v1/events/${eventId}/pool-assignment-settings`, {
      method: 'PUT',
      body: { [key]: value },
    });
    if (!r.ok) {
      // The control goes back to what the server still holds, and the API's own words
      // say why (an out-of-range number, say).
      setRuleSettings(prev ?? null);
      setError(failureMessage(r, t, t('organizer.refereesPage.rules.toggleFailed')));
      return;
    }
    await loadBoard();
  }

  /**
   * Run the auto-assign engine and overlay its proposals on the
   * current board. Until the operator clicks this, the board only
   * shows persisted assignments — no engine work happens on mount.
   */
  async function previewAutoAssign() {
    setPreviewing(true);
    setError(null);
    setNote(null);
    try {
      const r = await apiRequest<AssignmentBoard>(
        apiUrl,
        `/api/v1/events/${eventId}/referee-assignment-board/preview`,
        { method: 'POST' },
      );
      if (!r.ok) {
        setError(failureMessage(r, t, t('organizer.refereesPage.previewFailed')));
        return;
      }
      setBoard(r.data);
      if (!r.data.plan?.changes) setNote(t('organizer.refereesPage.planNothing'));
    } finally {
      setPreviewing(false);
    }
  }

  /** Discard the on-screen proposals by reloading the persisted board. */
  async function clearPreview() {
    await loadBoard();
  }

  async function applyPreview() {
    setRunning(true);
    setError(null);
    try {
      const r = await apiRequest(
        apiUrl,
        `/api/v1/events/${eventId}/referee-assignment-preview/apply`,
        // The plan on the screen, or nothing: the server refuses another one.
        { method: 'POST', body: plan ? { planKey: plan.key } : {} },
      );
      if (!r.ok) {
        setError(assignFailureText(t, r, t('organizer.refereesPage.assignmentApplyFailed')));
        return;
      }
      // After Apply, re-fetch the persisted-only board so the
      // dashed proposal chips become solid persisted chips.
      await loadBoard();
    } finally {
      setRunning(false);
    }
  }

  async function manualAssign(pick: AssignPick): Promise<AssignAnswer> {
    setRunning(true);
    setNote(null);
    try {
      const failed = t('organizer.refereesPage.assignmentApplyFailed');
      const sent = await postAssignment<AssignmentBoard>(apiUrl, eventId, pick, t, failed);
      if (sent.board) {
        setBoard(sent.board);
        // An older refusal's line would read as if this assignment failed.
        setError(null);
      }
      return sent.answer;
    } finally {
      setRunning(false);
    }
  }

  /**
   * One take-off, then a board refresh: the card's Unassign, "Clear assignments" and "Clear all".
   * What stays on bouts that have started is said.
   */
  async function takeOff(path: string, fallback: string) {
    setRunning(true);
    setError(null);
    setNote(null);
    try {
      const r = await apiRequest<TakenOff>(apiUrl, path, { method: 'DELETE' });
      if (!r.ok) {
        setError(assignFailureText(t, r, fallback));
        return;
      }
      setNote(takenOffNote(t, r.data));
      await loadBoard();
    } finally {
      setRunning(false);
    }
  }

  const unassign = (assignmentId: string) =>
    takeOff(
      `/api/v1/referee-assignments/${assignmentId}`,
      t('organizer.refereesPage.assignmentApplyFailed'),
    );
  const clearAllAssignments = () =>
    takeOff(
      `/api/v1/events/${eventId}/referee-assignments`,
      t('organizer.refereesPage.clearFailed'),
    );
  const clearPoolAssignments = (poolId: string) =>
    takeOff(`/api/v1/pools/${poolId}/referee-assignments`, t('organizer.refereesPage.clearFailed'));

  /** `confirmedDuties`: send anyway over the red duties the organiser saw (ruling 138). */
  async function lockAssignments(confirmedDuties: readonly string[] = []) {
    setLocking(true);
    setError(null);
    setNote(null);
    setLockRefused(null);
    try {
      const r = await requestLock(eventId, confirmedDuties);
      if (!r.ok) {
        // Refused by duties the one checker judges Impossible (ADR-019), or a plain failure.
        const refused = lockRefusal(r);
        if (refused) setLockRefused(refused);
        else setError(failureMessage(r, t, t('organizer.refereesPage.assignmentLockFailed')));
        return;
      }
      if (r.data.notTold > 0)
        setNote(t('organizer.refereesPage.lockNotTold').replace('{count}', String(r.data.notTold)));
      await loadBoard();
    } finally {
      setLocking(false);
    }
  }

  /**
   * Slice 7a of the referees overhaul: reverse the lock so the operator
   * can edit a confirmed board again. Confirmation dialog stays out of
   * scope here — `setError` surfaces backend failure via the existing
   * banner so the operator still sees the result.
   */
  async function unlockAssignments() {
    setLocking(true);
    setError(null);
    setNote(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/events/${eventId}/unlock-referee-assignments`, {
        method: 'POST',
      });
      if (!r.ok) {
        setError(failureMessage(r, t, t('organizer.refereesPage.assignmentUnlockFailed')));
        return;
      }
      await loadBoard();
    } finally {
      setLocking(false);
    }
  }

  /** One pool card wired to this tab's picker / unassign / clear / conflict state. */
  function renderPoolCard(pool: AssignmentBoardPool, showLice: boolean) {
    return (
      <PoolSlotCard
        key={pool.id}
        pool={pool}
        liceName={pool.liceId ? (liceNameById.get(pool.liceId) ?? null) : null}
        showLice={showLice}
        timeZone={eventTz}
        isReadOnly={isReadOnly || !!board?.locked}
        busy={running}
        skillNameById={skillNameById}
        skillColorById={skillColorById}
        onAssignClick={(slot) => setPicker({ pool, slot })}
        onUnassign={(assignmentId) => void unassign(assignmentId)}
        conflictFor={(personId) => conflictByKey.get(`${pool.id}|${personId}`)}
        onClearPool={() => setPendingClearPool({ id: pool.id, name: pool.name })}
      />
    );
  }

  /**
   * "By time slot" grid: every pool/bracket (any tournament) running at
   * the same time renders side-by-side, one column per lice, so the
   * operator staffs a whole time block at once. Replaces the per-
   * tournament tables — the timeline above gives the overview, the
   * cards carry the assignment controls.
   */
  function renderTimeslotSections() {
    if (timeslotBlocks.length === 0) return null;
    // One drop at a time: the read after the first would clear why the second was refused.
    const canDrag = !isReadOnly && !board?.locked && !running;
    // Interleave timeslot rows with non-competition programme blocks
    // (breaks / admin / workshop), ordered by start time.
    const rows: Array<
      | { kind: 'slot'; ms: number; block: (typeof timeslotBlocks)[number] }
      | { kind: 'break'; ms: number; brk: (typeof breakItems)[number] }
    > = [
      ...timeslotBlocks.map((block) => ({
        kind: 'slot' as const,
        ms: new Date(block.startTime).getTime(),
        block,
      })),
      ...breakItems.map((brk) => ({ kind: 'break' as const, ms: brk.startMs, brk })),
    ].sort((a, b) => a.ms - b.ms);
    return (
      <div className="space-y-6">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
          {t('organizer.refereesPage.byTimeslotTitle')}
        </h3>
        {rows.map((row) =>
          row.kind === 'break' ? (
            <div
              key={`break-${row.brk.id}`}
              style={blockTint(resolveBlockAccent(row.brk.kind, row.brk.colorHex))}
              className="flex items-center justify-center rounded-md border-y px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-foreground-secondary"
            >
              {row.brk.label}
            </div>
          ) : (
            <div
              key={row.block.startTime}
              id={`timeslot-${row.block.startTime}`}
              className="scroll-mt-4 space-y-2"
            >
              <div className="flex items-baseline gap-3">
                <span className="text-sm font-bold tabular-nums text-foreground">
                  {slotHeading(row.block.startTime, locale, eventTz)}
                </span>
                <div className="h-px flex-1 bg-border" />
              </div>
              <div className="overflow-x-auto pb-2">
                <div
                  className="grid gap-3"
                  style={{
                    gridTemplateColumns: `repeat(${liceColumns.length}, minmax(240px, 1fr))`,
                  }}
                >
                  {liceColumns.map((liceId) => {
                    const cellPools = row.block.pools.filter(
                      (p) => (p.liceId ?? NO_LICE) === liceId,
                    );
                    const isDropTarget =
                      dragOverCell?.blockStart === row.block.startTime &&
                      dragOverCell?.liceId === liceId;
                    return (
                      <div
                        key={liceId}
                        onDragOver={
                          canDrag
                            ? (e) => {
                                e.preventDefault();
                                if (!isDropTarget)
                                  setDragOverCell({ blockStart: row.block.startTime, liceId });
                              }
                            : undefined
                        }
                        onDragLeave={
                          canDrag ? () => isDropTarget && setDragOverCell(null) : undefined
                        }
                        onDrop={
                          canDrag
                            ? () => void handlePoolDrop(liceId, row.block.startTime)
                            : undefined
                        }
                        className={[
                          'space-y-2 rounded-lg',
                          isDropTarget ? 'ring-2 ring-indigo-400 ring-offset-1' : '',
                        ].join(' ')}
                      >
                        <p className="text-center text-[11px] font-semibold uppercase tracking-wider text-muted">
                          {liceId === NO_LICE
                            ? t('organizer.refereesPage.noLiceColumn')
                            : (liceNameById.get(liceId) ?? '—')}
                        </p>
                        {cellPools.length === 0 ? (
                          <p className="rounded-lg border border-dashed border-border py-6 text-center text-xs text-muted">
                            {t('organizer.refereesPage.idleLice')}
                          </p>
                        ) : (
                          cellPools.map((pool) => (
                            <div
                              key={pool.id}
                              draggable={canDrag}
                              onDragStart={() => {
                                dragPool.current = {
                                  id: pool.id,
                                  matchIds: pool.matchIds ?? [],
                                  liceId: pool.liceId ?? null,
                                  scheduledStart: pool.scheduledStart,
                                };
                              }}
                              onDragEnd={() => {
                                dragPool.current = null;
                              }}
                              className={canDrag ? 'cursor-grab active:cursor-grabbing' : ''}
                            >
                              {renderPoolCard(pool, false)}
                            </div>
                          ))
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ),
        )}
      </div>
    );
  }

  // One owner for the lock dimming, applied to the two wrappers that sandwich
  // the filter card.
  const lockedDimClass = board?.locked ? 'pointer-events-none opacity-60' : '';

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void previewAutoAssign()}
          disabled={loading || running || previewing || isReadOnly || board?.locked}
          className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold py-2 px-5 rounded-lg text-sm transition-colors"
        >
          {previewing
            ? t('organizer.refereesPage.previewingState')
            : t('organizer.refereesPage.previewAutoAssign')}
        </button>
        {plan && (
          <>
            <button
              type="button"
              onClick={() => void applyPreview()}
              disabled={isReadOnly || running || board?.locked}
              className="bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-foreground font-semibold py-2 px-5 rounded-lg text-sm transition-colors"
            >
              {running
                ? t('organizer.refereesPage.applying')
                : t('organizer.refereesPage.applyAutoAssign')}
            </button>
            <button
              type="button"
              onClick={() => void clearPreview()}
              disabled={running || previewing}
              className="border border-border hover:border-border text-foreground-secondary font-medium py-2 px-4 rounded-lg text-sm transition-colors disabled:opacity-50"
            >
              {t('organizer.refereesPage.clearPreview')}
            </button>
          </>
        )}
        {board?.locked ? (
          <button
            type="button"
            onClick={() => void unlockAssignments()}
            disabled={isReadOnly || locking}
            className="border border-warning/30 bg-warning/10 hover:border-warning text-warning font-medium py-2 px-4 rounded-lg text-sm transition-colors disabled:opacity-50"
          >
            {locking
              ? t('organizer.refereesPage.unlocking')
              : t('organizer.refereesPage.unlockAssignments')}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void lockAssignments()}
            disabled={isReadOnly || locking}
            className="border border-border hover:border-border text-foreground-secondary font-medium py-2 px-4 rounded-lg text-sm transition-colors disabled:opacity-50"
          >
            {locking
              ? t('organizer.refereesPage.locking')
              : t('organizer.refereesPage.lockAssignments')}
          </button>
        )}
        <button
          type="button"
          onClick={() => setPendingClearAll(true)}
          disabled={isReadOnly || running || board?.locked}
          className="border border-danger/30 text-danger hover:border-danger hover:bg-danger/10 font-medium py-2 px-4 rounded-lg text-sm transition-colors disabled:opacity-50"
        >
          {t('organizer.refereesPage.clearAll')}
        </button>
        <button
          type="button"
          onClick={() => void loadBoard()}
          disabled={loading}
          className="border border-border hover:border-border text-foreground-secondary font-medium py-2 px-4 rounded-lg text-sm transition-colors disabled:opacity-50"
        >
          {t('organizer.refereesPage.healthcheck')}
        </button>
        {conflictsToAct > 0 && (
          <button
            type="button"
            onClick={() =>
              document
                .getElementById('referee-health-panel')
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-danger/30 bg-danger/10 px-4 py-2 text-sm font-semibold text-danger transition-colors hover:border-danger hover:bg-danger/10"
          >
            <span aria-hidden="true">⚠</span>
            {t('organizer.refereesPage.conflict.checkButton').replace(
              '{count}',
              String(conflictsToAct),
            )}
          </button>
        )}
      </div>

      {error && board && <p className="text-sm text-danger">{error}</p>}
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}
      {lockRefused && (
        <LockRefusal
          conflicts={lockRefused}
          busy={locking}
          onSend={() => void lockAssignments(lockRefused.map((c) => c.key))}
          onCancel={() => setLockRefused(null)}
        />
      )}
      {loading ? (
        <p className="text-sm text-muted">{t('organizer.refereesPage.loading')}</p>
      ) : !board && error ? (
        <ReadFailed message={error} onRetry={() => void loadBoard()} />
      ) : !board || (board.pools.length === 0 && board.unscheduledPools.length === 0) ? (
        <div className="text-center py-16 border-2 border-dashed border-border rounded-xl">
          <p className="text-muted text-sm">{t('organizer.refereesPage.noPoolsForAssignments')}</p>
        </div>
      ) : (
        <>
          {/* Slice A: when the board is locked, render a banner above
              the grid and grey out everything below it so the operator
              has an unmistakable signal. The Lock/Unlock buttons stay
              live above this wrapper.
              The dimming is in TWO wrappers with the filter card between
              them, undimmed: locking freezes assignments, not looking, and
              this tab calls itself a read-only view. Splitting it here keeps
              the order on screen — health, filters, timeline — unchanged. */}
          <NoTimeYet count={board.unscheduledPools.length} />
          <UncheckedInstructorsNotice names={board.uncheckedInstructors} />
          {board.locked && (
            <div className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 px-4 py-2 text-sm text-warning">
              <span aria-hidden="true">🔒</span>
              <span>{t('organizer.refereesPage.lockedBanner')}</span>
            </div>
          )}
          <div className={lockedDimClass} aria-disabled={board.locked || undefined}>
            <div id="referee-health-panel" className="scroll-mt-4">
              <AssignmentDiagnosticsPanel
                board={board}
                skillNameById={skillNameById}
                {...(ruleSettings ? { ruleSettings } : {})}
                onChangeRule={(key, value) => void changeRule(key, value)}
                togglesDisabled={isReadOnly || running || previewing}
              />
            </div>
          </div>
          {/* Day + tournament filter — scopes the timeline and the
              by-timeslot view below. Stays live on a locked board. */}
          <AssignmentFilters
            days={eventDayIsos.map((iso) => ({ iso, label: formatDayShort(iso, locale, 'UTC') }))}
            selectedDayIso={selectedDayIso}
            onSelectDay={handleSelectDay}
            tournaments={tournamentOptions}
            selectedTournamentIds={selectedTournamentIds}
            onToggleTournament={handleToggleTournament}
            onSelectAllTournaments={() => setTournamentSelection(null)}
          />
          <div
            className={['space-y-4', lockedDimClass].join(' ').trim()}
            aria-disabled={board.locked || undefined}
          >
            {/* Event-wide timeline: every pool/bracket chip grouped by start
                time, with the UNSCHEDULED chip row. Unscheduled chips expand
                their card below; scheduled chips jump to their timeslot. */}
            <PoolTimelineGrid
              pools={timelinePools}
              title={t('organizer.refereesPage.eventTimelineTitle')}
              emptyLabel={t('organizer.refereesPage.eventTimelineEmpty')}
              timeZone={eventTz}
              eventId={eventId}
              breaks={timelineBreaks}
              onPoolClick={handleChipClick}
            />
            {expandedPool && (
              <div className="rounded-xl border-2 border-dashed border-border bg-background p-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                    {t('organizer.refereesPage.unscheduled')}
                  </p>
                  <button
                    type="button"
                    onClick={() => setExpandedPoolId(null)}
                    className="text-xs text-muted hover:text-foreground"
                  >
                    {t('organizer.refereesPage.collapseCard')}
                  </button>
                </div>
                <div className="max-w-md">{renderPoolCard(expandedPool, true)}</div>
              </div>
            )}
            {renderTimeslotSections()}
          </div>
        </>
      )}

      {picker && (
        <BoardCandidatePicker
          target={picker}
          skillNameById={skillNameById}
          manualAssign={manualAssign}
          busy={running}
          onClose={() => setPicker(null)}
        />
      )}

      <ConfirmDialog
        open={pendingClearAll}
        title={t('organizer.refereesPage.clearAllConfirmTitle')}
        description={t('organizer.refereesPage.clearAllConfirm')}
        confirmLabel={t('organizer.refereesPage.clearAllConfirmAction')}
        cancelLabel={t('organizer.refereesPage.cancel')}
        danger
        busy={running}
        onCancel={() => setPendingClearAll(false)}
        onConfirm={() => {
          setPendingClearAll(false);
          void clearAllAssignments();
        }}
      />

      <ConfirmDialog
        open={pendingClearPool !== null}
        title={t('organizer.refereesPage.clearPoolConfirmTitle')}
        description={
          pendingClearPool
            ? t('organizer.refereesPage.clearPoolConfirm').replace(
                '{poolName}',
                pendingClearPool.name,
              )
            : ''
        }
        confirmLabel={t('organizer.refereesPage.clearPoolConfirmAction')}
        cancelLabel={t('organizer.refereesPage.cancel')}
        danger
        busy={running}
        onCancel={() => setPendingClearPool(null)}
        onConfirm={() => {
          if (pendingClearPool) {
            const id = pendingClearPool.id;
            setPendingClearPool(null);
            void clearPoolAssignments(id);
          }
        }}
      />
    </section>
  );
}

interface PersonResult {
  id: string;
  given_name: string;
  family_name: string;
  club_label: string | null;
  claimed_by_user_id: string | null;
  /**
   * Every participant gets a global_person_id at create time via the
   * persons.service matcher. Nullable here only as a legacy-data
   * safety net; in fresh-deploy practice it's always set.
   */
  global_person_id: string | null;
}

/** The place of the roster and of the skills until both were read: each counts the other. */
function RosterUnread({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  const { t } = useI18n();
  if (error) return <ReadFailed message={error} onRetry={onRetry} />;
  return <p className="text-muted text-sm">{t('organizer.refereesPage.loading')}</p>;
}

export default function RefereesPage() {
  const { t } = useI18n();
  const params = useParams<{ slug: string; eventId: string }>();
  const { slug, eventId } = params;
  const apiUrl = getPublicApiUrl();
  const { isReadOnly } = useEventStatus(eventId);
  const [activeTab, setActiveTab] = useState<RefereeWorkspaceTab>('referees');

  useEffect(() => {
    function syncHash() {
      const hash = window.location.hash.replace('#', '');
      if (
        hash === 'assignments' ||
        hash === 'qualifications' ||
        hash === 'referees' ||
        hash === 'staffing'
      ) {
        setActiveTab(hash);
      }
    }
    syncHash();
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  function selectTab(tab: RefereeWorkspaceTab) {
    setActiveTab(tab);
    window.history.replaceState(null, '', `#${tab}`);
  }

  // ── Data state ──────────────────────────────────────────────────────────────
  const [skills, setSkills] = useState<RefereeSkill[]>([]);
  const [referees, setReferees] = useState<EventRefereeRow[]>([]);
  /** Slice 8: list of tournaments on the event — feeds the per-tournament
   *  availability chip column. Fetched once on mount. */
  const [eventTournaments, setEventTournaments] = useState<Array<{ id: string; name: string }>>([]);
  /** Every date of the event (`YYYY-MM-DD`), first to last — feeds the per-day
   *  availability column. Derived from event.start_date / end_date. */
  const [eventDates, setEventDates] = useState<string[]>([]);
  const [qualIdMap, setQualIdMap] = useState<QualIdMap>(new Map());
  // "No skills" and "No referees" need an answer that says so. A failed re-read keeps the last one.
  const [skillsRead, setSkillsRead] = useState(false);
  const [refereesRead, setRefereesRead] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [refereesError, setRefereesError] = useState<string | null>(null);
  const unread = !skillsRead || !refereesRead;
  // ConfirmDialog state for destructive skill delete (replaces native confirm).
  const [pendingDeleteSkill, setPendingDeleteSkill] = useState<{
    id: string;
    name: string;
  } | null>(null);
  /**
   * id → human name lookup for resolving a slot's role (a skill id) back
   * to the operator-typed name. Fed into refereeRoleName() at every assignment
   * render site so custom skills never surface as raw ids like
   * `custom-bed9d10f-a1b2c3`.
   */
  /** Slice 6: skills the operator hasn't hidden — drives list columns,
   *  the role picker, and the chip-colour Map. The catalog still gets the
   *  full list so it can render the un-hide toggle for hidden rows. */
  const visibleSkills = useMemo(() => skills.filter((s) => !s.isHidden), [skills]);
  const skillNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const skill of visibleSkills) {
      if (skill.name) map.set(skill.id, skill.name);
    }
    return map;
  }, [visibleSkills]);
  const skillColorById = useMemo(() => {
    const map = new Map<string, string>();
    for (const skill of visibleSkills) {
      if (skill.color) map.set(skill.id, skill.color);
    }
    return map;
  }, [visibleSkills]);

  // ── Refresh keys ────────────────────────────────────────────────────────────
  const [skillsKey, setSkillsKey] = useState(0);
  const [refereesKey, setRefereesKey] = useState(0);

  // Count of qualified referees per skill — fuels the badge in each
  // role column header on the Referees sub-tab.
  const qualifiedCountBySkill = useMemo(() => countQualifiedBySkill(referees), [referees]);

  // ── Search state ────────────────────────────────────────────────────────────
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchResults, setSearchResults] = useState<PersonResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  // ── Saving state ────────────────────────────────────────────────────────────
  const [savingQual, setSavingQual] = useState<string | null>(null);

  // ── Skill modal state ───────────────────────────────────────────────────────
  // R4: `initial.description` + `isSystem` flow through so the modal
  // can show the description field on both kinds while keeping
  // name/colour read-only on system skills.
  const [skillModal, setSkillModal] = useState<{
    mode: 'add' | 'edit';
    skillId?: string;
    isSystem?: boolean;
    initial?: { name: string; color: string; description?: string };
  } | null>(null);

  // ── Toast ───────────────────────────────────────────────────────────────────
  const toast = useToast();

  // ── Fetch skills catalog ────────────────────────────────────────────────────

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<RefereeSkill[]>(apiUrl, `/api/v1/events/${eventId}/referee-skills`, {
      signal: controller.signal,
    }).then((r) => {
      setSkillsError(
        r.ok ? null : failureMessage(r, t, t('organizer.refereesPage.skillsLoadFailed')),
      );
      if (!r.ok) return;
      setSkills(r.data);
      setSkillsRead(true);
    });
    return () => controller.abort();
  }, [eventId, apiUrl, skillsKey, t]);

  // Slice 8: tournaments + event days for the availability chip columns.
  useEffect(() => {
    const controller = new AbortController();
    // Both silent: the availability chips just render without tournaments or
    // without days, which is what an event carrying neither also renders.
    void Promise.all([
      apiRequest<Array<{ id: string; name: string }>>(
        apiUrl,
        `/api/v1/events/${eventId}/tournaments`,
        { signal: controller.signal },
      ),
      apiRequest<{ start_date: string; end_date?: string | null }>(
        apiUrl,
        `/api/v1/events/${eventId}`,
        { signal: controller.signal },
      ),
    ]).then(([tRes, eRes]) => {
      if (tRes.ok) {
        setEventTournaments(tRes.data.map((t) => ({ id: t.id, name: t.name })));
      }
      if (eRes.ok) {
        // Events endpoint returns snake_case start_date / end_date.
        const ev = eRes.data;
        const end = ev.end_date ?? ev.start_date;
        const dates: string[] = [];
        for (
          let date: string | null = ev.start_date;
          date && date <= end;
          date = addDays(date, 1)
        ) {
          dates.push(date);
        }
        setEventDates(dates);
      }
    });
    return () => controller.abort();
  }, [eventId, apiUrl]);

  // ── Fetch referees (enriched) + qual id map ─────────────────────────────────

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      apiRequest<EventRefereeRow[]>(apiUrl, `/api/v1/events/${eventId}/referees`, {
        signal: controller.signal,
      }),
      // The old endpoint returns records with personId (as person_id) and
      // role (= skillId).
      apiRequest<Array<{ id: string; personId?: string; person_id?: string; role: string }>>(
        apiUrl,
        `/api/v1/events/${eventId}/referee-qualifications`,
        { signal: controller.signal },
      ),
    ]).then(([refRes, qualRes]) => {
      const failed = [refRes, qualRes].find((r) => !r.ok);
      setRefereesError(
        failed && !failed.ok
          ? failureMessage(failed, t, t('organizer.refereesPage.refereesLoadFailed'))
          : null,
      );
      if (!refRes.ok || !qualRes.ok) return;

      setReferees(refRes.data);
      setRefereesRead(true);

      // Build qual id map: key = `${personId}:${skillId}` → qualId
      const map = new Map<string, string>();
      for (const q of qualRes.data) {
        const pid = q.personId ?? q.person_id;
        if (pid) map.set(`${pid}:${q.role}`, q.id);
      }
      setQualIdMap(map);
    });

    return () => controller.abort();
  }, [eventId, apiUrl, refereesKey, t]);

  // ── Person search ───────────────────────────────────────────────────────────
  // Fires whenever the input has focus. Empty `search` returns all event
  // participants (backend caps at 50) so the operator can pick someone to
  // promote to referee without having to type first.

  useEffect(() => {
    if (!searchFocused) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear stale search results when the input loses focus
      setSearchResults([]);
      setSearchError(null);
      return;
    }
    const trimmed = search.trim();
    // For a typed query we still debounce; for the empty-on-focus case we
    // fire immediately so the dropdown shows up as soon as the input opens.
    const controller = new AbortController();
    const delay = trimmed.length === 0 ? 0 : 250;
    const timer = setTimeout(() => {
      const path = trimmed
        ? `/api/v1/events/${eventId}/persons/lookup?q=${encodeURIComponent(trimmed)}`
        : `/api/v1/events/${eventId}/persons/lookup`;
      // A refused search says so under the box; the next key, or a click in the box, asks again.
      void apiRequest<PersonResult[]>(apiUrl, path, { signal: controller.signal }).then((r) => {
        if (!r.ok && r.kind === 'aborted') return;
        setSearchResults(r.ok ? r.data : []);
        setSearchError(
          r.ok ? null : failureMessage(r, t, t('organizer.refereesPage.searchFailed')),
        );
      });
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, searchFocused, eventId, apiUrl, t]);

  // ── Actions ─────────────────────────────────────────────────────────────────

  async function addReferee(personId: string) {
    const r = await apiRequest(apiUrl, `/api/v1/events/${eventId}/referees/${personId}`, {
      method: 'POST',
    });
    if (!r.ok) {
      const message = failureMessage(r, t, t('organizer.refereesPage.addRefereeFailed'));
      if (message) toast.error(message);
    }
    setRefereesKey((k) => k + 1);
  }

  async function upsertQualification(personId: string, skillId: string, rating: number | null) {
    setSavingQual(`${personId}-${skillId}`);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/events/${eventId}/referee-qualifications`, {
        method: 'PUT',
        body: { personId, role: skillId, rating },
      });
      if (!r.ok) {
        const message = failureMessage(r, t, t('organizer.refereesPage.qualificationSaveFailed'));
        if (message) toast.error(message);
      }
      setRefereesKey((k) => k + 1);
    } finally {
      setSavingQual(null);
    }
  }

  async function removeQualification(personId: string, skillId: string) {
    // Look up the qual UUID from our local map
    const qualId = qualIdMap.get(`${personId}:${skillId}`);
    if (!qualId) {
      // Fallback: refetch in case id map is stale
      setRefereesKey((k) => k + 1);
      return;
    }
    setSavingQual(`${personId}-${skillId}`);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/referee-qualifications/${qualId}`, {
        method: 'DELETE',
      });
      if (!r.ok) {
        const message = failureMessage(r, t, t('organizer.refereesPage.qualificationRemoveFailed'));
        if (message) toast.error(message);
      }
      setRefereesKey((k) => k + 1);
    } finally {
      setSavingQual(null);
    }
  }

  /**
   * Delete a custom skill. The backend rejects system skills, and returns
   * 409 with a reason list when the skill is still referenced (by active
   * qualifications and/or staffing slot configs — extended in migration
   * 0060). We surface the reason verbatim so the operator knows what to
   * un-reference before retrying.
   */
  async function deleteSkill(skillId: string) {
    const r = await apiRequest(apiUrl, `/api/v1/referee-skills/${skillId}`, { method: 'DELETE' });
    if (!r.ok) {
      // The 409's reason list is the whole point here — it names what still
      // references the skill, which is what has to be un-referenced first.
      const fallback =
        r.kind === 'http' && r.status === 409
          ? t('organizer.refereesPage.catalogDeleteBlocked')
          : t('organizer.refereesPage.catalogDeleteFailed');
      const message = failureMessage(r, t, fallback);
      if (message) toast.error(message);
      return;
    }
    toast.success(t('organizer.refereesPage.catalogDeleteSuccess'));
    setSkillsKey((k) => k + 1);
    setRefereesKey((k) => k + 1);
  }

  /**
   * Slice 6: hide / un-hide a skill for this event. The backend
   * upserts (or deletes) a row in event_hidden_skills — works for
   * system skills too, scoped per event.
   */
  async function toggleSkillVisibility(skill: RefereeSkill, nextHidden: boolean) {
    const r = await apiRequest(
      apiUrl,
      `/api/v1/events/${eventId}/referee-skills/${skill.id}/visibility`,
      { method: 'PATCH', body: { isHidden: nextHidden } },
    );
    if (!r.ok) {
      const message = failureMessage(r, t, t('organizer.refereesPage.catalogVisibilityFailed'));
      if (message) toast.error(message);
      return;
    }
    setSkillsKey((k) => k + 1);
  }

  /**
   * R5: persist a drag-reorder of skills. Re-fetches the catalog so
   * SkillCatalog re-renders in the new order.
   */
  async function reorderSkills(orderedSkillIds: string[]) {
    const r = await apiRequest(apiUrl, `/api/v1/events/${eventId}/referee-skills/reorder`, {
      method: 'PATCH',
      body: { orderedSkillIds },
    });
    if (!r.ok) {
      const message = failureMessage(r, t, t('organizer.refereesPage.catalogReorderFailed'));
      if (message) toast.error(message);
      return;
    }
    setSkillsKey((k) => k + 1);
  }

  async function updateAvailability(
    personId: string,
    patch: { tournamentIds?: string[]; days?: DayTick[] },
  ) {
    // Optimistic update
    setReferees((prev) =>
      prev.map((r) =>
        r.personId === personId
          ? {
              ...r,
              tournamentIds: patch.tournamentIds ?? r.tournamentIds,
              days: patch.days ?? r.days,
            }
          : r,
      ),
    );

    const r = await apiRequest(
      apiUrl,
      `/api/v1/events/${eventId}/referees/${personId}/availability`,
      {
        method: 'PATCH',
        body: {
          ...(patch.tournamentIds ? { tournamentIds: patch.tournamentIds } : {}),
          ...(patch.days ? { days: daysBody(patch.days) } : {}),
        },
      },
    );

    // Either way, reload: on success the API may have stored every tick as none (ruling 145);
    // on failure the chips are drawn as the operator set them, not as stored.
    setRefereesKey((k) => k + 1);
    if (!r.ok) {
      const message = failureMessage(r, t, t('organizer.refereesPage.availabilitySaveFailed'));
      if (message) toast.error(message);
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <main className="p-8 max-w-full">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <div className="flex items-center gap-2 text-sm text-muted mb-1">
            <OrgCrumb slug={slug} className="hover:text-foreground-secondary" />
            <span>/</span>
            <EventCrumb
              slug={slug}
              eventId={eventId}
              className="hover:text-foreground-secondary"
              fallback={t('organizer.refereesPage.eventBreadcrumb')}
            />
            <span>/</span>
            <span className="text-foreground font-medium">
              {t('organizer.refereesPage.refereesTitle')}
            </span>
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-3xl">
            {t('organizer.refereesPage.pageTitle')}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {activeTab === 'qualifications' && (
            <button
              onClick={() => setSkillModal({ mode: 'add' })}
              disabled={isReadOnly}
              title={isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
              className="border border-accent text-accent hover:bg-accent/10 font-medium py-2 px-4 rounded-lg text-sm transition-colors disabled:opacity-50"
            >
              + {t('organizer.refereesPage.addCustomSkill')}
            </button>
          )}
          <Link
            href={`/org/${slug}/events/${eventId}/pools`}
            className="border border-border hover:border-border text-foreground-secondary font-medium py-2 px-4 rounded-lg text-sm transition-colors"
          >
            {t('organizer.refereesPage.backToPools')}
          </Link>
        </div>
      </div>

      <div className="mb-6 border-b border-border">
        <nav aria-label={t('organizer.refereesPage.navLabel')} className="-mb-px flex gap-6">
          {(['referees', 'qualifications', 'staffing', 'assignments'] as RefereeWorkspaceTab[]).map(
            (tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => selectTab(tab)}
                aria-current={activeTab === tab ? 'page' : undefined}
                className={[
                  'border-b-2 px-1 py-3 text-sm font-medium transition-colors',
                  activeTab === tab
                    ? 'border-accent text-accent'
                    : 'border-transparent text-muted hover:border-border hover:text-foreground-secondary',
                ].join(' ')}
              >
                {t(`organizer.refereesPage.tabs.${tab}`)}
              </button>
            ),
          )}
        </nav>
      </div>

      <p className="mb-4 text-sm leading-relaxed text-foreground-secondary">
        {t(`organizer.refereesPage.tabIntros.${activeTab}`)}
      </p>

      {activeTab === 'assignments' ? (
        <AssignmentsTab
          eventId={eventId}
          apiUrl={apiUrl}
          isReadOnly={isReadOnly}
          skillNameById={skillNameById}
          skillColorById={skillColorById}
        />
      ) : (activeTab === 'referees' || activeTab === 'qualifications') && unread ? (
        <RosterUnread
          error={skillsError ?? refereesError}
          onRetry={() => {
            setSkillsKey((k) => k + 1);
            setRefereesKey((k) => k + 1);
          }}
        />
      ) : activeTab === 'qualifications' ? (
        <SkillCatalog
          skills={skills}
          referees={referees}
          isReadOnly={isReadOnly}
          onReorder={(ids) => void reorderSkills(ids)}
          onEditSkill={(skill) =>
            setSkillModal({
              mode: 'edit',
              skillId: skill.id,
              isSystem: skill.isSystem,
              initial: {
                name: skill.name,
                color: skill.color,
                description: skill.description ?? '',
              },
            })
          }
          onDeleteSkill={(skill) => setPendingDeleteSkill({ id: skill.id, name: skill.name })}
          onUpsertQualification={(personId, skillId, rating) =>
            void upsertQualification(personId, skillId, rating)
          }
          onRemoveQualification={(personId, skillId) => void removeQualification(personId, skillId)}
          onToggleVisibility={(skill, nextHidden) => void toggleSkillVisibility(skill, nextHidden)}
        />
      ) : activeTab === 'staffing' ? (
        <StaffingTab eventId={eventId} apiUrl={apiUrl} skills={skills} isReadOnly={isReadOnly} />
      ) : (
        <>
          {/* Add referee search */}
          {activeTab === 'referees' && (
            <div className="bg-background border border-border rounded-xl p-4 mb-6">
              <p className="text-sm font-medium text-foreground-secondary mb-2">
                {t('organizer.refereesPage.addRefereeButton')}
              </p>
              <div className="relative">
                <input
                  aria-label={t('organizer.refereesPage.searchParticipantPlaceholder')}
                  type="search"
                  value={search}
                  disabled={isReadOnly}
                  onChange={(e) => setSearch(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  // Delay so clicks on the result list register before the
                  // dropdown closes; 200ms covers a fast click reliably.
                  onBlur={() => setTimeout(() => setSearchFocused(false), 200)}
                  placeholder={
                    isReadOnly
                      ? t('organizer.deletionRequest.archivedReadOnly')
                      : t('organizer.refereesPage.searchParticipantPlaceholder')
                  }
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 ring-accent disabled:opacity-50 disabled:cursor-not-allowed"
                />
                {searchError && (
                  <p role="alert" className="mt-1 text-sm text-danger">
                    {searchError}
                  </p>
                )}
                {searchResults.length > 0 && (
                  <div className="absolute top-full left-0 right-0 mt-1 bg-surface border border-border rounded-lg shadow-lg z-10 max-h-48 overflow-y-auto">
                    {searchResults.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between px-3 py-2 hover:bg-background border-b border-border last:border-0"
                      >
                        <div>
                          <p className="text-sm font-medium text-foreground">
                            {p.given_name} {p.family_name}
                          </p>
                          {p.club_label && <p className="text-xs text-muted">{p.club_label}</p>}
                        </div>
                        <button
                          onClick={() => {
                            // Backend accepts either a global_persons.id OR an
                            // event-scoped persons.id — see ensureEventReferee.
                            // Falling back to p.id lets participants without
                            // a cached global_person_id still be added.
                            void addReferee(p.global_person_id ?? p.id);
                            setSearch('');
                            setSearchResults([]);
                          }}
                          className="text-xs border border-border rounded px-2 py-0.5 hover:bg-background"
                        >
                          {t('organizer.refereesPage.addQualification')}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Referee table.
              On the Qualifications tab we render the header (with the 3
              default skill columns) even when no referees exist yet, so the
              operator can see what skills will be available. The body shows
              an empty-state row instead of hiding the whole table. */}
          {referees.length === 0 ? (
            <div className="text-center py-16 border-2 border-dashed border-border rounded-xl">
              <p className="text-muted text-sm">{t('organizer.refereesPage.noReferees')}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-border text-left text-muted">
                    {/* Name column */}
                    <th className="py-2 pr-4 font-medium whitespace-nowrap">
                      {t('organizer.refereesPage.personColumn')} ({referees.length})
                    </th>

                    {/* Skill columns — the matrix moved from the Qualifications
                        tab onto the Referees tab as part of the R1 staffing
                        overhaul. Qualifications is now a skill catalog. */}
                    {activeTab === 'referees' &&
                      visibleSkills.map((skill) => (
                        <th
                          key={skill.id}
                          className={[
                            'py-2 px-3 font-medium text-center whitespace-nowrap rounded-t',
                            tintBgClassFor(skill.color),
                          ].join(' ')}
                        >
                          <div className="flex items-center justify-center gap-1">
                            <span>{skill.name}</span>
                            <span
                              className="rounded-full bg-surface/70 px-1.5 py-0.5 text-[10px] font-semibold text-foreground-secondary"
                              title={t('organizer.refereesPage.catalogColCount')}
                            >
                              {qualifiedCountBySkill.get(skill.id) ?? 0}
                            </span>
                            {!skill.isSystem && (
                              <button
                                onClick={() =>
                                  setSkillModal({
                                    mode: 'edit',
                                    skillId: skill.id,
                                    isSystem: skill.isSystem,
                                    initial: {
                                      name: skill.name,
                                      color: skill.color,
                                      description: skill.description ?? '',
                                    },
                                  })
                                }
                                disabled={isReadOnly}
                                className="text-muted hover:text-foreground-secondary ml-0.5 disabled:opacity-50 disabled:cursor-not-allowed"
                                title={
                                  isReadOnly
                                    ? t('organizer.deletionRequest.archivedReadOnly')
                                    : t('organizer.refereesPage.editSkill')
                                }
                              >
                                ✎
                              </button>
                            )}
                          </div>
                        </th>
                      ))}

                    {/* Availability columns — Slice 8: granular chip picker
                        per tournament + per day instead of two booleans. */}
                    {activeTab === 'referees' && (
                      <>
                        <th className="py-2 px-3 font-medium text-center whitespace-nowrap">
                          {t('organizer.refereesPage.availableTournamentsColumn')}
                        </th>
                        <th className="py-2 px-3 font-medium text-center whitespace-nowrap">
                          {t('organizer.refereesPage.availableDaysColumn')}
                        </th>
                      </>
                    )}

                    {/* Assignment summary */}
                    {activeTab === 'referees' && (
                      <th className="py-2 px-3 font-medium whitespace-nowrap">
                        {t('organizer.refereesPage.assignedTo')}
                      </th>
                    )}

                    {/* Total matches */}
                    {activeTab === 'referees' && (
                      <th className="py-2 px-3 font-medium text-center whitespace-nowrap">
                        {t('organizer.refereesPage.totalMatches')}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {/* The Qualifications-tab empty-state row used to live here.
                      With the catalog rewrite the qualifications branch
                      short-circuits above and never reaches this table,
                      so the row is no longer reachable. */}
                  {referees.map((ref) => (
                    <tr key={ref.personId} className="border-b border-border hover:bg-background">
                      {/* Name cell */}
                      <td className="py-3 pr-4 align-top">
                        <p className="font-medium text-foreground">
                          {nameOrUnknown(ref.displayName, 'referee', t)}
                        </p>
                        {ref.clubLabel && <p className="text-xs text-muted">{ref.clubLabel}</p>}
                        <span className="text-xs text-success font-medium">
                          {t('organizer.refereesPage.globalProfileLinked')}
                        </span>
                      </td>

                      {/* Skill cells — relocated from Qualifications to Referees in R1. */}
                      {activeTab === 'referees' &&
                        visibleSkills.map((skill) => {
                          const qual = ref.qualifications.find((q) => q.skillId === skill.id);
                          const isSaving = savingQual === `${ref.personId}-${skill.id}`;
                          return (
                            <td key={skill.id} className="py-3 px-3 text-center align-top">
                              {qual ? (
                                <div className="flex flex-col items-center gap-1">
                                  <SkillBadge color={skill.color} label={skill.name} />
                                  <StarRating
                                    value={qual.rating}
                                    onChange={(v) => {
                                      if (!isReadOnly && ref.personId) {
                                        void upsertQualification(ref.personId, skill.id, v);
                                      }
                                    }}
                                  />
                                  <button
                                    onClick={() => {
                                      if (ref.personId) {
                                        void removeQualification(ref.personId, skill.id);
                                      }
                                    }}
                                    disabled={isSaving || isReadOnly}
                                    title={
                                      isReadOnly
                                        ? t('organizer.deletionRequest.archivedReadOnly')
                                        : undefined
                                    }
                                    className="text-xs text-danger hover:text-danger-hover disabled:opacity-50"
                                  >
                                    {t('organizer.refereesPage.removeQualification')}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  onClick={() => {
                                    if (ref.personId) {
                                      void upsertQualification(ref.personId, skill.id, null);
                                    }
                                  }}
                                  disabled={isSaving || !ref.personId || isReadOnly}
                                  className="text-xs text-muted hover:text-foreground-secondary border border-dashed border-border rounded px-2 py-0.5 disabled:opacity-50"
                                  title={
                                    isReadOnly
                                      ? t('organizer.deletionRequest.archivedReadOnly')
                                      : !ref.personId
                                        ? t('organizer.refereesPage.linkProfileFirst')
                                        : undefined
                                  }
                                >
                                  {t('organizer.refereesPage.addQualification')}
                                </button>
                              )}
                            </td>
                          );
                        })}

                      {/* Slice 8: per-tournament chip picker. */}
                      {activeTab === 'referees' && (
                        <td className="py-3 px-3 align-middle">
                          <AvailabilityChips
                            options={eventTournaments.map((t) => ({
                              value: t.id,
                              label: t.name,
                            }))}
                            selected={ref.tournamentIds}
                            disabled={isReadOnly}
                            allLabel={t('organizer.refereesPage.availableAllTournamentsShort')}
                            onChange={(ids) =>
                              void updateAvailability(ref.personId, { tournamentIds: ids })
                            }
                          />
                        </td>
                      )}

                      {/* Slice 8: per-day chip picker. */}
                      {activeTab === 'referees' && (
                        <td className="py-3 px-3 align-middle">
                          <DayAvailability
                            days={ref.days}
                            eventDates={eventDates}
                            disabled={isReadOnly}
                            onSave={(days) => void updateAvailability(ref.personId, { days })}
                          />
                        </td>
                      )}

                      {/* Assignment summary cell */}
                      {activeTab === 'referees' && (
                        <td className="py-3 px-3 align-top">
                          {ref.assignments.length === 0 ? (
                            <span className="text-xs text-muted">—</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {ref.assignments.slice(0, 3).map((a) => (
                                <span
                                  key={a.tournamentId}
                                  className="inline-flex items-center gap-1 text-xs bg-border text-foreground-secondary rounded px-2 py-0.5"
                                >
                                  {a.tournamentName}
                                  <span className="text-muted">·</span>
                                  {a.matchCount}{' '}
                                  {a.matchCount === 1
                                    ? t('organizer.refereesPage.match')
                                    : t('organizer.refereesPage.matches')}
                                </span>
                              ))}
                              {ref.assignments.length > 3 && (
                                <span
                                  className="text-xs text-muted cursor-default"
                                  title={ref.assignments
                                    .slice(3)
                                    .map(
                                      (a) =>
                                        `${a.tournamentName} · ${a.matchCount} ${a.matchCount === 1 ? t('organizer.refereesPage.match') : t('organizer.refereesPage.matches')}`,
                                    )
                                    .join(', ')}
                                >
                                  {t('organizer.refereesPage.moreCount', {
                                    count: ref.assignments.length - 3,
                                  })}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                      )}

                      {/* Total matches */}
                      {activeTab === 'referees' && (
                        <td className="py-3 px-3 text-center align-middle">
                          <span className="font-medium text-foreground">{ref.totalMatchCount}</span>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Skill modal */}
      {skillModal && (
        <SkillModal
          mode={skillModal.mode}
          skillId={skillModal.skillId}
          isSystem={skillModal.isSystem}
          initial={skillModal.initial}
          eventId={eventId}
          apiUrl={apiUrl}
          onClose={() => setSkillModal(null)}
          onSaved={() => {
            setSkillModal(null);
            setSkillsKey((k) => k + 1);
            setRefereesKey((k) => k + 1);
          }}
          onDeleted={() => {
            setSkillModal(null);
            setSkillsKey((k) => k + 1);
            setRefereesKey((k) => k + 1);
          }}
        />
      )}

      <ConfirmDialog
        open={pendingDeleteSkill !== null}
        title={t('organizer.refereesPage.catalogDeleteConfirmTitle')}
        description={
          pendingDeleteSkill
            ? t('organizer.refereesPage.catalogDeleteConfirm').replace(
                '{name}',
                pendingDeleteSkill.name,
              )
            : ''
        }
        confirmLabel={t('organizer.refereesPage.catalogDeleteConfirmAction')}
        cancelLabel={t('organizer.refereesPage.cancel')}
        danger
        onCancel={() => setPendingDeleteSkill(null)}
        onConfirm={() => {
          if (pendingDeleteSkill) {
            const id = pendingDeleteSkill.id;
            setPendingDeleteSkill(null);
            void deleteSkill(id);
          }
        }}
      />
    </main>
  );
}
