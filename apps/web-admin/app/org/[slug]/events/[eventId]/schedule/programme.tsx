'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  BlockWarning,
  FitProposal,
  PartOver,
  SuggestConfig,
  TournamentWarning,
  GenerateResult,
  ProgrammeBlock,
  ProgrammeSuggestion,
} from '@myclash/types';
import { blockTint, resolveBlockAccent } from '@myclash/types';
import { useConfirm } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest } from '@myclash/api-client';
import { GenerateBlockLines, isBlockFine } from './GenerateBlockLines';
import { eachDay, initialDay } from '@myclash/schedule-core';
import { DEFAULT_EVENT_TIMEZONE, hhmmToMinutes } from '@myclash/time';
import { minToTime, nextBlockStartTime, plannerDay, resequenceDay } from './programme-timeline';
import { loadPlannerBlocks } from './schedule-reads';
import { savedBlockOf } from './programme-payload';
import { isProgrammeChanged, mutateSchedule, refusalText } from './schedule-mutations';
import { ProgrammeSheetInputs } from './sheet-inputs';
import type { ProgrammeSheet } from './useProgrammeSheet';
import { ColorSwatchPicker } from '@/components/ColorSwatchPicker';
import { getPublicApiUrl } from '@/lib/api-url';
import { SuggestNotes } from './SuggestNotes';
import { SuggestOver } from './SuggestOver';
import { useProgrammeDraft } from './useProgrammeDraft';
import { displayName } from '@/lib/block-name';
import { namesItself } from '@myclash/types/programme-names';

// Workshops are managed on the dedicated workshop board, not the event
// programme — no 'workshop' entry here (any legacy rows are filtered out).
const BLOCK_TYPE_ICONS: Record<string, string> = {
  admin: '📋',
  competition: '⚔️',
  break: '☕',
};

/** The id of a bar made in this panel. */
const newBlockId = (): string =>
  'randomUUID' in crypto
    ? crypto.randomUUID()
    : `tmp-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export function ProgrammePlanner({
  eventId,
  onGenerateDone,
  onBlocksChanged,
  topSuggestNonce,
  programmeRefreshKey,
  sheet,
  readOnly,
  generateScheduleLabel,
  generateGridLabel,
}: {
  eventId: string;
  /**
   * Fired after a successful Generate Grid run. Receives the
   * GenerateResult so the page can surface a toast above the grid
   * (replaces the inline result banner this component used to show).
   */
  onGenerateDone: (result: GenerateResult) => void;
  /**
   * Fired after any persisted change to programme blocks or scheduled
   * matches that the grid should re-fetch — Save, Reset, and the
   * "Generate produced 0 matches" branch (where blocks were re-saved
   * and existing matches wiped but no toast fires). The page wires
   * this to bump the grid's mount key so the grid re-reads the new
   * state instead of going stale.
   */
  onBlocksChanged?: () => void;
  /**
   * When this number changes, the planner runs `suggest()`. Lets the
   * page expose a "Generate schedule" button without lifting the
   * entire config state out of this component. Increment the nonce
   * from the parent on click.
   */
  topSuggestNonce?: number;
  /**
   * When this number changes, the planner re-runs its block-list
   * mount fetch. Symmetric to onBlocksChanged → gridRefreshKey: the
   * page bumps this whenever the grid mutates a block (inline ×
   * delete, drag-move) so the drawer stays in sync without the
   * operator closing + re-opening it.
   */
  programmeRefreshKey?: number;
  /**
   * The Event's planner sheet. The page owns it, above the grid's remount key:
   * the grid remounts this planner after Save, Reset and Generate and when its
   * panel collapses, and a sheet read by a fresh mount could land before the
   * last mount's save and put an old number back.
   */
  sheet: ProgrammeSheet;
  /**
   * The Event is archived: the server refuses the sheet, Suggest, Save, Generate
   * and Reset. The rows stay open: an edit of a row is kept on this screen only.
   */
  readOnly: boolean;
  /** Localised button labels — fall back to English defaults if unset. */
  generateScheduleLabel?: string;
  generateGridLabel?: string;
}) {
  const apiUrl = getPublicApiUrl();
  const { confirm, confirmDialog } = useConfirm();
  const { t } = useI18n();

  const { blocks, seen, setBlocks, adopt, reread } = useProgrammeDraft();
  const [warnings, setWarnings] = useState<BlockWarning[]>([]);
  /** What the last Suggest could not estimate, a line a Tournament (S4). */
  const [tournamentWarnings, setTournamentWarnings] = useState<TournamentWarning[]>([]);
  /** What the last Suggest could not hold in the Event's days. */
  const [over, setOver] = useState<PartOver[]>([]);
  /** The ways to make it fit, with the sheet they were worked out on. */
  const [fit, setFit] = useState<{
    from: string;
    /** The bars that Suggest made: "Apply" asks before it replaces any other. */
    bars: string;
    proposals: FitProposal[];
  } | null>(null);
  /**
   * The one place this drawer turns a refused write into words.
   *
   * It replaces a second `readErrorMessage` — a private copy of the body read
   * that `@myclash/api-client` owns, and one that stopped at `message`/`error`.
   * A programme the API refuses is refused by NAME ("block 3 ends before it
   * starts", every field a validator rejected), and each of those reasons now
   * reaches the operator instead of the first one or none.
   */
  function fail(err: unknown, fallback: string): void {
    setError(refusalText(err, t, fallback));
    setStale(isProgrammeChanged(err));
  }

  // Null until the sheet loads: the browser holds no defaults of its own (ADR-018).
  const config = sheet.config;
  /** The day tab the organiser picked; null = the opening day, derived below. */
  const [pickedDay, setActiveDay] = useState<number | null>(null);
  /** Today's place among the Event's days (O6); null when the Event does not run today. */
  const [todayIndex, setTodayIndex] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  /** Load failed → the board is not a trustworthy base for a replace-all save. */
  const [loadFailed, setLoadFailed] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generateResult, setGenerateResult] = useState<GenerateResult | null>(null);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The last save was refused: somebody else changed the programme. */
  const [stale, setStale] = useState(false);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  // Day multi-select for Generate: distinct days present in the blocks; the
  // operator unticks days to leave them untouched. `skipDays` = unticked.
  const distinctDays = useMemo(
    () => [...new Set(blocks.map((b) => b.dayIndex))].sort((a, b) => a - b),
    [blocks],
  );
  const [skipDays, setSkipDays] = useState<Set<number>>(new Set());

  // Drag state
  const dragIndex = useRef<number | null>(null);

  // Number of days from blocks
  const numDays = Math.max(1, ...blocks.map((b) => b.dayIndex + 1));
  // Opens on today when today has a tab (O6), else on day 1.
  const activeDay = plannerDay(pickedDay, todayIndex, numDays);
  // Workshops live on their own board — never list legacy workshop blocks here.
  const dayBlocks = blocks.filter((b) => b.dayIndex === activeDay && b.blockType !== 'workshop');

  // ── Load saved blocks ─────────────────────────────────────────────────────

  useEffect(() => {
    // A failed load must NOT look like an empty programme. PUT
    // /events/:eventId/programme is a replace-all ("Replace all programme blocks
    // for an event"), so silently starting from [] and letting the organizer
    // save would destroy the real programme. Any non-ok — 401, 5xx, a network
    // blip — has to be visible and has to block saving. For the same reason it is
    // the organiser's read, never the public one (ruling 166b).
    void loadPlannerBlocks(apiUrl, eventId)
      .then((r) => {
        if (r.ok) {
          reread(r.data);
          return;
        }
        setLoadFailed(true);
      })
      .finally(() => setLoading(false));
  }, [eventId, apiUrl, programmeRefreshKey, reread]);

  // Quiet: a failed read only leaves the planner on day 1, as before.
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<{ start_date: string; end_date?: string | null; timezone?: string | null }>(
      apiUrl,
      `/api/v1/events/${eventId}`,
      { signal: controller.signal },
    ).then((r) => {
      if (!r.ok) return;
      const days = eachDay(r.data.start_date, r.data.end_date);
      const today = initialDay(
        days,
        r.data.timezone ?? DEFAULT_EVENT_TIMEZONE,
        new Date().toISOString(),
      );
      setTodayIndex(today ? days.indexOf(today) : null);
    });
    return () => controller.abort();
  }, [eventId, apiUrl]);

  // ── Auto-suggest ───────────────────────────────────────────────────────────

  /**
   * A suggestion replaces the whole programme and is saved at once, so it asks when there is one
   * (ruling 1854). It counts the bars saved now: another organiser can have added some since this
   * panel opened. When they cannot be read, nothing is replaced.
   */
  async function confirmAndSuggest() {
    const replaced = await askToReplace();
    if (replaced) await suggest(config, replaced);
  }

  /** The bars the organiser agrees to replace, as they are saved now; null when they do not. */
  async function askToReplace(): Promise<ProgrammeBlock[] | null> {
    setSuggesting(true);
    setError(null);
    const saved = await loadPlannerBlocks(apiUrl, eventId);
    setSuggesting(false);
    if (!saved.ok) {
      setError(t('admin.common.loadFailedNoSave'));
      return null;
    }
    const count = Math.max(saved.data.length, blocks.length);
    const ok =
      count === 0 ||
      (await confirm({
        cancelLabel: t('actions.cancel'),
        title: t('organizer.schedulePage.planner.suggestConfirmTitle'),
        description: t('organizer.schedulePage.planner.suggestConfirmDescription', { count }),
        confirmLabel: t('organizer.schedulePage.planner.suggestConfirmLabel'),
        danger: true,
      }));
    // The bars just counted: the save is compared with those.
    return ok ? saved.data : null;
  }

  /**
   * "Apply": the numbers go in the sheet as if typed, and the day is planned again on them. No
   * question when the bars are still the ones Suggest made; a bar added or edited since is the
   * organiser's, and is not replaced without one.
   */
  async function applyFit(next: SuggestConfig) {
    const untouched = JSON.stringify(blocks) === fit?.bars;
    const replaced = untouched ? seen : await askToReplace();
    if (replaced) await suggest(sheet.edit(next, true), replaced);
  }

  async function suggest(on: SuggestConfig | null, replaced: ProgrammeBlock[] = seen) {
    // Nothing to suggest from before the sheet loads; the header's nonce can
    // change that early.
    if (!on) return;
    setSuggesting(true);
    setError(null);
    try {
      await sheet.flush();
      const suggestion = await mutateSchedule<ProgrammeSuggestion>(
        `${apiUrl}/api/v1/events/${eventId}/programme/suggest`,
        { method: 'POST', body: on },
      );
      if (!suggestion) return;
      // Auto-save: every suggestion overwrites whatever was in
      // place before, so persist immediately. Operators no longer
      // need a second click on "Save programme" to make a fresh
      // suggestion survive a refresh.
      const saved = await persistProgramme(suggestion.blocks, replaced);
      adopt(saved);
      setWarnings(suggestion.warnings);
      setTournamentWarnings(suggestion.tournamentWarnings);
      setOver(suggestion.over);
      setFit({
        from: JSON.stringify(on),
        bars: JSON.stringify(saved),
        proposals: suggestion.fit,
      });
      setActiveDay(0);
    } catch (err) {
      fail(err, t('admin.common.suggestionFailed'));
    } finally {
      setSuggesting(false);
    }
  }

  // Top "Generate schedule" button lives in the page header; clicking
  // it bumps `topSuggestNonce` and we re-run suggest here. The nonce is
  // compared with the one this mount started from. A "first run" flag used to
  // stand in for that, and it survived StrictMode's second effect pass, which
  // then ran Suggest on mount and replaced the saved programme.
  const mountNonceRef = useRef(topSuggestNonce);
  useEffect(() => {
    if (topSuggestNonce === mountNonceRef.current) return;
    mountNonceRef.current = topSuggestNonce;
    void confirmAndSuggest();
    // confirmAndSuggest is intentionally not a dependency — defining it inside the
    // component changes identity on every render; we just want the nonce
    // to drive a single call per click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topSuggestNonce]);

  // ── Save ───────────────────────────────────────────────────────────────────

  /**
   * Saves these bars in the place of `replaced`, the ones last read. Refused when somebody else
   * changed the programme since (ruling 1859): the edits stay on screen, with "Reload".
   */
  async function persistProgramme(
    source: ProgrammeBlock[],
    replaced: ProgrammeBlock[],
  ): Promise<ProgrammeBlock[]> {
    const body = { blocks: source.map(savedBlockOf), seen: replaced.map(savedBlockOf) };
    // Through the board's own transport, which throws on a refusal — the
    // contract the three callers below already rely on.
    const saved = await mutateSchedule<ProgrammeBlock[]>(
      `${apiUrl}/api/v1/events/${eventId}/programme`,
      { method: 'PUT', body },
    );
    return saved ?? [];
  }

  async function saveProgramme() {
    setSaving(true);
    setError(null);
    try {
      // The grid remounts this panel after a save, so the sheet goes first.
      await sheet.flush();
      const saved = await persistProgramme(blocks, seen);
      adopt(saved);
      onBlocksChanged?.();
    } catch (err) {
      fail(err, t('admin.common.saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  // ── Reset ──────────────────────────────────────────────────────────────────

  /**
   * Nuclear reset: drop every programme block AND clear every
   * scheduled match time + lice assignment in the event. Tournaments,
   * pools, brackets stay; only their schedule is erased.
   */
  async function confirmAndReset() {
    const ok = await confirm({
      cancelLabel: t('actions.cancel'),
      title: t('organizer.schedulePage.planner.resetConfirmTitle'),
      description: t('organizer.schedulePage.planner.resetConfirmDescription'),
      confirmLabel: t('organizer.schedulePage.planner.resetConfirmLabel'),
      danger: true,
    });
    if (ok) await resetSchedule();
  }

  async function resetSchedule() {
    setResetting(true);
    setError(null);
    try {
      await sheet.flush();
      await mutateSchedule(`${apiUrl}/api/v1/events/${eventId}/programme/full`, {
        method: 'DELETE',
      });
      adopt([]);
      setWarnings([]);
      setTournamentWarnings([]);
      setOver([]);
      setGenerateResult(null);
      onBlocksChanged?.();
    } catch (err) {
      fail(err, t('admin.common.resetScheduleFailed'));
    } finally {
      setResetting(false);
    }
  }

  // ── Generate ───────────────────────────────────────────────────────────────

  async function confirmAndGenerate() {
    const ok = await confirm({
      cancelLabel: t('actions.cancel'),
      title: t('organizer.schedulePage.planner.generateConfirmTitle'),
      description: t('organizer.schedulePage.planner.generateConfirmDescription'),
      confirmLabel: t('organizer.schedulePage.planner.generateConfirmLabel'),
    });
    if (ok) await generate();
  }

  async function generate() {
    setGenerating(true);
    setError(null);
    try {
      await sheet.flush();
      const saved = await persistProgramme(blocks, seen);
      adopt(saved);
      // Scope generation to the ticked days; omit the body to mean "all days".
      const dayIndices = distinctDays.filter((d) => !skipDays.has(d));
      const scoped = dayIndices.length > 0 && dayIndices.length < distinctDays.length;
      const result = await mutateSchedule<GenerateResult>(
        `${apiUrl}/api/v1/events/${eventId}/programme/generate`,
        { method: 'POST', ...(scoped ? { body: { dayIndices } } : {}) },
      );
      if (!result) return;
      // Generation packs the day sequentially, so it may have shifted
      // admin/break/competition block times to remove overlaps. Re-fetch the
      // programme so the drawer list mirrors the persisted times instead of the
      // pre-generate ones (the grid already re-fetches via its refresh key).
      // Non-fatal — the list catches up on next drawer open.
      const refreshed = await loadPlannerBlocks(apiUrl, eventId);
      if (refreshed.ok) adopt(refreshed.data);
      // When 0 matches landed (e.g. no lices, no draw run), keep the
      // result on-screen here so the operator can read per-block
      // diagnostics. Only bubble up the success → drawer auto-close
      // + page toast when something actually shipped. Either way the
      // backend wiped existing scheduled matches before re-attempting,
      // so the grid needs to re-fetch.
      if (result.matchesScheduled > 0) {
        onGenerateDone(result);
      } else {
        setGenerateResult(result);
        onBlocksChanged?.();
      }
    } catch (err) {
      fail(err, t('admin.common.generationFailed'));
      // Some bars can have moved before it failed: read them, or the next save would be refused for
      // a change nobody else made. A refusal for somebody else's change keeps its "Reload".
      if (!isProgrammeChanged(err)) {
        const now = await loadPlannerBlocks(apiUrl, eventId);
        if (now.ok) reread(now.data);
      }
    } finally {
      setGenerating(false);
    }
  }

  // ── Block manipulation ─────────────────────────────────────────────────────

  /**
   * Append a blank block to the active day. Operator fills it in via
   * the existing inline editors (BlockRow) and persists with "Save
   * programme" — same code path as auto-suggested blocks. Defaults to
   * an admin block since that's the only type that doesn't require
   * picking a linked competition/workshop up front.
   */
  function addBlock() {
    if (!config) return;
    const id = newBlockId();
    const sortOrder = blocks.filter((b) => b.dayIndex === activeDay).length;
    // Continue right after the day's last block (30-min default span) rather
    // than always jumping back to the day start.
    const startTime = nextBlockStartTime(blocks, activeDay, config.dayStartTime);
    const endTime = minToTime(hhmmToMinutes(startTime) + 30);
    const newBlock: ProgrammeBlock = {
      id,
      eventId,
      dayIndex: activeDay,
      sortOrder,
      blockType: 'admin',
      competitionRound: 1,
      competitionRounds: 1,
      label: '',
      competitionId: null,
      competitionName: null,
      nameKind: null,
      competitionPhase: null,
      workshopId: null,
      liceCount: 0,
      startTime,
      endTime,
      colorHex: null,
      generatedAt: null,
      // A bar of the organiser's own is never an estimate (S4).
      estimated: false,
    };
    setBlocks((prev) => [...prev, newBlock]);
  }

  function updateBlock(id: string, patch: Partial<ProgrammeBlock>) {
    setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  }

  function removeBlock(id: string) {
    setBlocks((prev) => prev.filter((b) => b.id !== id));
  }

  function applyWarning(blockId: string) {
    const w = warnings.find((w) => w.blockId === blockId);
    if (!w) return;
    updateBlock(blockId, { endTime: w.suggestedEndTime });
    setWarnings((prev) => prev.filter((x) => x.blockId !== blockId));
  }

  function dismissWarning(blockId: string) {
    setWarnings((prev) => prev.filter((x) => x.blockId !== blockId));
  }

  // Drag-drop reorder within current day
  function handleDragStart(idx: number) {
    dragIndex.current = idx;
    setDraggingIndex(idx);
  }

  function handleDragOver(e: React.DragEvent, idx: number) {
    e.preventDefault();
    const from = dragIndex.current;
    if (from === null || from === idx || !config) return;

    const dayBlockIds = dayBlocks.map((b) => b.id);
    const allBlocks = [...blocks];

    // Find global indices
    const fromId = dayBlockIds[from]!;
    const toId = dayBlockIds[idx]!;
    const fromGlobal = allBlocks.findIndex((b) => b.id === fromId);
    const toGlobal = allBlocks.findIndex((b) => b.id === toId);

    if (fromGlobal === -1 || toGlobal === -1) return;

    const [removed] = allBlocks.splice(fromGlobal, 1);
    allBlocks.splice(toGlobal, 0, removed!);
    // Reindex sortOrder, then re-flow the active day's times so the blocks
    // run back-to-back in the new order (durations preserved).
    const reordered = allBlocks.map((b, i) => ({ ...b, sortOrder: i }));
    setBlocks(resequenceDay(reordered, activeDay, config.dayStartTime));
    dragIndex.current = idx;
    setDraggingIndex(idx);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <span className="w-8 h-8 border-2 border-border border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Configuration sidebar stacks above the day blocks inside the
          drawer. Tailwind responsive prefixes (lg:) are viewport, not
          container — when this lived in a 2-col split it crushed the
          day-blocks column to ~140 px and cropped block cards on the
          grid behind. Stacking matches the operator's workflow: set
          knobs once, edit blocks 90 % of the time. */}
      <aside className="space-y-3 rounded-xl border border-border bg-surface p-4 text-sm">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
          {t('organizer.schedulePage.planner.configTitle')}
        </h2>
        {sheet.loadFailed && (
          <div className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {t('organizer.schedulePage.planner.sheetLoadFailed')}
          </div>
        )}
        {config && (
          <fieldset disabled={readOnly} className="contents">
            <ProgrammeSheetInputs
              config={config}
              tournaments={sheet.tournaments}
              onEdit={sheet.edit}
            />
          </fieldset>
        )}
        {sheet.saveError && (
          <div className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {sheet.saveError}
          </div>
        )}
        <button
          onClick={() => void confirmAndSuggest()}
          data-testid="schedule-suggest"
          disabled={suggesting || !config || readOnly}
          className="w-full bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-foreground font-semibold py-2 px-4 rounded-md text-sm"
        >
          {suggesting
            ? t('organizer.schedulePage.planner.generating')
            : `✦ ${generateScheduleLabel ?? t('organizer.schedulePage.generateScheduleAction')}`}
        </button>
      </aside>

      {/* Preview / output column. */}
      <div className="min-w-0 space-y-4">
        {loadFailed && (
          <div className="bg-danger/10 border border-danger/30 text-danger rounded-lg px-4 py-3 text-sm mb-4">
            {t('admin.common.loadFailedNoSave')}
          </div>
        )}

        {error && (
          <div className="bg-danger/10 border border-danger/30 text-danger rounded-lg px-4 py-3 text-sm mb-4">
            {error}
            {stale && (
              <button
                type="button"
                // Remounts this panel and the board: both read the programme again.
                onClick={() => onBlocksChanged?.()}
                className="ml-3 rounded-md border border-danger/30 bg-surface px-2 py-1 text-xs font-semibold hover:bg-background"
              >
                {t('organizer.schedulePage.planner.reloadProgramme')}
              </button>
            )}
          </div>
        )}

        {generateResult && (
          <div
            className={[
              'rounded-lg px-4 py-3 text-sm mb-4 border',
              generateResult.matchesScheduled > 0
                ? 'bg-success/10 border-success/30 text-success'
                : 'bg-warning/10 border-warning/30 text-warning',
            ].join(' ')}
          >
            <div className="font-semibold">
              {t('organizer.schedulePage.planner.generatedCount', {
                count: generateResult.matchesScheduled,
              })}
            </div>
            {!generateResult.blockDiagnostics?.some(isBlockFine) && (
              <div className="mt-1">{t('organizer.schedulePage.planner.generatedNothing')}</div>
            )}
            {generateResult.warnings
              .filter((w) => w.code === 'pool_round_overlaps')
              .map((w) => (
                <div key={w.blockId} className="mt-1 text-warning" role="status">
                  {t('organizer.schedulePage.planner.poolRoundOverlaps', {
                    bar:
                      blocks.filter((b) => b.id === w.blockId).map((b) => displayName(b, t))[0] ??
                      '',
                  })}
                </div>
              ))}
            {generateResult.blockDiagnostics && generateResult.blockDiagnostics.length > 0 && (
              <GenerateBlockLines
                diagnostics={generateResult.blockDiagnostics}
                className="mt-2 space-y-0.5 text-xs"
              />
            )}
          </div>
        )}

        <SuggestOver
          over={over}
          proposals={fit && fit.from === JSON.stringify(config) ? fit.proposals : null}
          disabled={suggesting || readOnly}
          onApply={(next) => void applyFit(next)}
        />
        <SuggestNotes warnings={tournamentWarnings} />

        {/* Day tabs */}
        {numDays > 1 && (
          <div className="flex gap-1 mb-4">
            {Array.from({ length: numDays }, (_, i) => (
              <button
                key={i}
                onClick={() => setActiveDay(i)}
                className={[
                  'px-3 py-1.5 rounded-lg text-sm font-medium transition-colors',
                  activeDay === i
                    ? 'bg-accent text-accent-foreground'
                    : 'text-foreground-secondary hover:bg-border',
                ].join(' ')}
              >
                {t('organizer.schedulePage.planner.dayTab', { n: i + 1 })}
              </button>
            ))}
          </div>
        )}

        {/* Block list */}
        {dayBlocks.length === 0 ? (
          <div className="bg-info/10 border border-info/30 text-info rounded-lg px-4 py-3 text-sm mb-4">
            {t('organizer.schedulePage.planner.noBlocksForDay')}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 mb-2">
            {dayBlocks.map((block, idx) => {
              const warning = warnings.find((w) => w.blockId === block.id);
              return (
                <BlockRow
                  key={block.id}
                  block={block}
                  warning={warning}
                  dragging={draggingIndex === idx}
                  onDragStart={() => handleDragStart(idx)}
                  onDragOver={(e) => handleDragOver(e, idx)}
                  onDragEnd={() => {
                    dragIndex.current = null;
                    setDraggingIndex(null);
                  }}
                  onChange={(patch) => updateBlock(block.id, patch)}
                  onRemove={() => removeBlock(block.id)}
                  onApplyWarning={() => applyWarning(block.id)}
                  onDismissWarning={() => dismissWarning(block.id)}
                />
              );
            })}
          </div>
        )}

        {/* Slice B: manual block add — appended in component state,
            persisted on next "Save programme". */}
        <button
          type="button"
          onClick={addBlock}
          disabled={!config}
          className="mb-4 inline-flex items-center gap-1 rounded-md border border-dashed border-border px-3 py-1.5 text-xs font-medium text-foreground-secondary hover:border-muted hover:text-foreground"
        >
          {t('organizer.schedulePage.planner.addBlock')}
        </button>

        {/* Day multi-select — which days Generate (re)builds. Only shown
            for multi-day programmes; unticked days are left untouched. */}
        {distinctDays.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background px-3 py-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">
              {t('organizer.schedulePage.planner.generateDays')}
            </span>
            {distinctDays.map((d) => {
              const checked = !skipDays.has(d);
              return (
                <label
                  key={d}
                  className="flex items-center gap-1 text-sm text-foreground-secondary"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSkipDays((prev) => {
                        const next = new Set(prev);
                        if (checked) next.add(d);
                        else next.delete(d);
                        return next;
                      })
                    }
                  />
                  {t('organizer.schedulePage.planner.dayTab', { n: d + 1 })}
                </label>
              );
            })}
          </div>
        )}

        {/* Action bar */}
        <div className="flex items-center gap-3 flex-wrap">
          <button
            onClick={() => void saveProgramme()}
            disabled={saving || loadFailed || blocks.length === 0 || readOnly}
            title={readOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
            className="border border-border rounded-md px-4 py-2 text-sm font-medium hover:bg-background disabled:opacity-50"
          >
            {saving
              ? t('organizer.schedulePage.planner.saving')
              : t('organizer.schedulePage.planner.saveProgramme')}
          </button>
          <button
            onClick={() => void confirmAndGenerate()}
            data-testid="schedule-generate"
            disabled={generating || loadFailed || blocks.length === 0 || readOnly}
            className="bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-foreground font-semibold py-2 px-4 rounded-md text-sm"
          >
            {generating
              ? t('organizer.schedulePage.planner.generating')
              : `${generateGridLabel ?? t('organizer.schedulePage.generateGridAction')} →`}
          </button>
          <button
            onClick={() => void confirmAndReset()}
            disabled={resetting || loadFailed || readOnly}
            className="ml-auto rounded-md border border-danger/30 px-4 py-2 text-sm font-medium text-danger hover:bg-danger/10 disabled:opacity-50"
            title={t('organizer.schedulePage.planner.resetTitle')}
          >
            {resetting
              ? t('organizer.schedulePage.planner.resetting')
              : t('organizer.schedulePage.planner.resetSchedule')}
          </button>
        </div>
      </div>

      {confirmDialog}
    </div>
  );
}

// ── BlockRow ──────────────────────────────────────────────────────────────────

export function BlockRow({
  block,
  warning,
  dragging,
  onDragStart,
  onDragOver,
  onDragEnd,
  onChange,
  onRemove,
  onApplyWarning,
  onDismissWarning,
}: {
  block: ProgrammeBlock;
  warning?: BlockWarning;
  dragging: boolean;
  onDragStart: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onChange: (patch: Partial<ProgrammeBlock>) => void;
  onRemove: () => void;
  onApplyWarning: () => void;
  onDismissWarning: () => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  // Uncoloured blocks are not untinted — they get their kind's default accent,
  // the same one the swatch picker below rings.
  const accent = resolveBlockAccent(block.blockType, block.colorHex);

  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      style={blockTint(accent)}
      className={['border rounded-xl transition-opacity', dragging ? 'opacity-40' : ''].join(' ')}
    >
      {/* Main row */}
      <div className="flex items-center gap-3 px-3 py-2.5">
        {/* Drag handle */}
        <span className="text-muted cursor-grab active:cursor-grabbing text-lg leading-none select-none">
          ⠿
        </span>

        {/* Icon */}
        <span className="text-base leading-none">{BLOCK_TYPE_ICONS[block.blockType] ?? '📌'}</span>

        {/* Times — custom HH:MM text inputs (not native <input type="time">,
            which renders AM/PM in 12-hour locales). Matches the config form. */}
        <div className="flex items-center gap-1 text-xs text-muted font-mono flex-shrink-0">
          <input
            aria-label={t('organizer.fieldNames.startTime')}
            type="text"
            inputMode="numeric"
            pattern="^([01]?[0-9]|2[0-3]):[0-5][0-9]$"
            placeholder="HH:MM"
            maxLength={5}
            value={block.startTime}
            onChange={(e) => onChange({ startTime: e.target.value })}
            className="border-0 bg-transparent text-xs font-mono w-12 focus:outline-none focus:ring-1 focus:ring-accent rounded"
          />
          <span>–</span>
          <input
            aria-label={t('organizer.fieldNames.endTime')}
            type="text"
            inputMode="numeric"
            pattern="^([01]?[0-9]|2[0-3]):[0-5][0-9]$"
            placeholder="HH:MM"
            maxLength={5}
            value={block.endTime}
            onChange={(e) => onChange({ endTime: e.target.value })}
            className="border-0 bg-transparent text-xs font-mono w-12 focus:outline-none focus:ring-1 focus:ring-accent rounded"
          />
        </div>

        {/* Label */}
        <span className="flex-1 text-sm font-medium text-foreground truncate">
          {displayName(block, t)}
        </span>

        {/* Its part is not drawn yet: its time is an estimate (S4, ruling 75). */}
        {block.estimated && (
          <span className="text-xs bg-info/10 border border-info/30 text-info rounded-full px-2 py-0.5 flex-shrink-0">
            {t('common.programme.estimated')}
          </span>
        )}

        {/* Lice badge */}
        {block.liceCount > 0 && (
          <span className="text-xs bg-surface border border-border rounded-full px-2 py-0.5 text-muted flex-shrink-0">
            {block.liceCount === 1
              ? t('organizer.schedulePage.planner.liceCountSingular', { count: block.liceCount })
              : t('organizer.schedulePage.planner.liceCountPlural', { count: block.liceCount })}
          </span>
        )}

        {/* Warning badge */}
        {warning && (
          <span className="text-xs bg-warning/10 border border-warning/30 text-warning rounded-full px-2 py-0.5 flex-shrink-0">
            {t('organizer.schedulePage.planner.overflowBadge', { min: warning.overflowMinutes })}
          </span>
        )}

        {/* Expand / remove */}
        <button
          onClick={() => setExpanded((v) => !v)}
          className="text-muted hover:text-foreground-secondary text-xs px-1"
        >
          {expanded ? '▲' : '▾'}
        </button>
        <button onClick={onRemove} className="text-muted hover:text-danger text-xs px-1">
          ✕
        </button>
      </div>

      {/* Warning actions */}
      {warning && (
        <div className="px-10 pb-2 flex items-center gap-3 text-xs text-warning">
          <span>{warning.message}.</span>
          <button onClick={onApplyWarning} className="underline hover:no-underline">
            {t('organizer.schedulePage.planner.suggestFit', { time: warning.suggestedEndTime })}
          </button>
          <button onClick={onDismissWarning} className="text-muted hover:text-foreground-secondary">
            {t('organizer.schedulePage.planner.override')}
          </button>
        </div>
      )}

      {/* Expanded details */}
      {expanded && (
        <div className="px-10 pb-3 grid grid-cols-2 gap-2 text-xs border-t border-current border-opacity-10 pt-2">
          {block.blockType === 'competition' && (
            <label className="flex flex-col gap-0.5">
              <span className="text-muted">{t('organizer.schedulePage.planner.licesLabel')}</span>
              <input
                type="number"
                min={1}
                value={block.liceCount}
                onChange={(e) => onChange({ liceCount: Number(e.target.value) })}
                className="border border-border rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-accent w-20"
              />
            </label>
          )}
          <label className="flex flex-col gap-0.5 col-span-2">
            <span className="text-muted">{t('organizer.schedulePage.planner.labelLabel')}</span>
            <input
              type="text"
              // A typed name, or none: the block is then named at display (ruling 85).
              value={block.label ?? ''}
              placeholder={displayName({ ...block, label: null }, t)}
              // Emptied, a bar that cannot name itself keeps an empty name: Save refuses it.
              onChange={(e) =>
                onChange({
                  label: e.target.value.trim() ? e.target.value : namesItself(block) ? null : '',
                })
              }
              className="border border-border rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-accent"
            />
          </label>
          {block.blockType !== 'competition' && (
            <div className="col-span-2 flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <span className="text-muted">
                  {t('organizer.schedulePage.editPopover.colorLabel')}
                </span>
                {block.colorHex ? (
                  <button
                    onClick={() => onChange({ colorHex: null })}
                    className="text-[11px] font-medium text-muted hover:text-foreground-secondary"
                  >
                    {t('organizer.schedulePage.editPopover.colorDefault')}
                  </button>
                ) : null}
              </div>
              <ColorSwatchPicker
                value={block.colorHex ?? ''}
                defaultColor={accent}
                onChange={(hex) => onChange({ colorHex: hex })}
                ariaLabel={t('organizer.schedulePage.editPopover.colorAriaLabel')}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
