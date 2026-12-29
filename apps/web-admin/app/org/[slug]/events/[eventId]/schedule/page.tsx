'use client';

import { useCallback, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { EventCrumb, OrgCrumb } from '@/components/Crumbs';
import type { GenerateResult } from '@myclash/types';
import { ProgrammePlanner } from './programme';
import { ScheduleGrid } from './grid';
import { LiveNowBanner } from './live-now-banner';
import { useI18n } from '@myclash/next-i18n/client';
import { GenerateAnswer } from './GenerateAnswer';
import { getPublicApiUrl } from '@/lib/api-url';
import { useProgrammeSheet } from './useProgrammeSheet';
import { useEventStatus } from '../_hooks/useEventStatus';
import type { PlanWrite } from './useScheduleUndo';

export default function SchedulePage() {
  const params = useParams<{ slug: string; eventId: string }>();
  const { slug, eventId } = params;
  const { t } = useI18n();
  const askedPiste = useSearchParams().get('piste');
  // On an archived Event the server refuses every save of this page (ruling 377).
  const { isReadOnly } = useEventStatus(eventId);

  // Bumping these nonces tells the children to act:
  //   - gridRefreshKey        → grid remounts after a "Place the bouts" run so it
  //                             re-fetches matches + programme blocks (drawer → grid).
  //   - programmeRefreshKey   → planner re-runs its mount fetch after the grid
  //                             mutates a block (inline ×, drag-move). Symmetric to
  //                             gridRefreshKey so both surfaces stay in sync (grid → drawer).
  //   - sheetVersion          → grid re-reads, WITHOUT remounting, after the planner
  //                             saves its sheet. The planner is rendered inside the
  //                             grid, so a remount would take away the box being typed in.
  const [gridRefreshKey, setGridRefreshKey] = useState(0);
  const [programmeRefreshKey, setProgrammeRefreshKey] = useState(0);
  const [sheetVersion, setSheetVersion] = useState(0);
  // The board is drawn again after each Generate and Save: it opens on the day it showed.
  const [boardDay, setBoardDay] = useState<string | null>(null);
  // The planner changes the plan too: no Ctrl+Z goes out during its writes, and the board's Undo reads
  // its list after each.
  const planWrite = useRef<PlanWrite>(() => () => {});
  const takePlanWrite = useCallback((ofBoard: PlanWrite) => {
    planWrite.current = ofBoard;
  }, []);
  // The planner's sheet lives here, above the grid's `key`. The grid remounts
  // the planner after Save, Reset and Generate and when its panel collapses; a
  // sheet read by each fresh mount could land before the last mount's save.
  const sheet = useProgrammeSheet({
    apiUrl: getPublicApiUrl(),
    eventId,
    onSaved: () => setSheetVersion((v) => v + 1),
  });

  // Toast surfaces the GenerateResult above the grid after a Generate run.
  const [generateToast, setGenerateToast] = useState<GenerateResult | null>(null);

  const configureLabel = t('organizer.schedulePage.configureAction');

  return (
    <main>
      <div className="px-8 pt-8">
        {/* Breadcrumb */}
        <div className="flex items-center gap-2 text-sm text-muted mb-1">
          <OrgCrumb slug={slug} className="hover:text-foreground-secondary" />
          <span>/</span>
          <EventCrumb
            slug={slug}
            eventId={eventId}
            className="hover:text-foreground-secondary"
            fallback={t('organizer.schedulePage.breadcrumbEvent')}
          />
          <span>/</span>
          <span className="text-foreground font-medium">
            {t('organizer.schedulePage.breadcrumbSchedule')}
          </span>
        </div>
        <div className="mb-6 flex items-center justify-between gap-3 flex-wrap">
          <h1 className="font-display font-bold text-2xl sm:text-3xl">
            {t('organizer.schedulePage.title')}
          </h1>
          <div className="flex items-center gap-2">
            <Link
              href={`/org/${slug}/events/${eventId}/ai-assistant?type=schedule_grid`}
              className="rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground-secondary hover:bg-background"
            >
              {t('organizer.aiAssistant.suggest')}
            </Link>
          </div>
        </div>

        <LiveNowBanner eventId={eventId} />
      </div>

      {generateToast && (
        <GenerateAnswer
          // A new answer opens its own details.
          key={gridRefreshKey}
          result={generateToast}
          onDismiss={() => setGenerateToast(null)}
        />
      )}

      {/* Grid is the workspace; the Configure (Programme Planner) panel now
          lives in the grid's right sidebar, under the Unscheduled list. */}
      <div className="px-4 pb-8">
        <ScheduleGrid
          key={gridRefreshKey}
          slug={slug}
          eventId={eventId}
          onProgrammeMutated={() => setProgrammeRefreshKey((k) => k + 1)}
          sheetVersion={sheetVersion}
          planSheet={sheet.valid}
          hoursSheet={sheet.stored}
          onExtendDay={sheet.extendDay}
          askedPiste={askedPiste}
          firstDraw={gridRefreshKey === 0}
          keptDay={boardDay}
          onDayChange={setBoardDay}
          readOnly={isReadOnly}
          onPlanWriteReady={takePlanWrite}
          configurePanel={
            <div className="rounded-xl border border-border bg-surface p-3">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
                {configureLabel}
              </h2>
              <ProgrammePlanner
                eventId={eventId}
                programmeRefreshKey={programmeRefreshKey}
                onGenerateDone={(result) => {
                  setGridRefreshKey((k) => k + 1);
                  setGenerateToast(result);
                }}
                onBlocksChanged={() => setGridRefreshKey((k) => k + 1)}
                sheet={sheet}
                readOnly={isReadOnly}
                onPlanWrite={() => planWrite.current()}
              />
            </div>
          }
        />
      </div>
    </main>
  );
}
