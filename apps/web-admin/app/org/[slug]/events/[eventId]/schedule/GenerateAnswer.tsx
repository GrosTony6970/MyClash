'use client';

import { useState } from 'react';
import type { GenerateResult } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { GenerateBlockLines, isBlockFine, isBlockToFix } from './GenerateBlockLines';
import { GenerateWarnings } from './GenerateWarnings';

/** The count, then what needs a look. */
function AnswerText({
  result,
  ok,
  nothing,
}: {
  result: GenerateResult;
  ok: boolean;
  nothing: boolean;
}) {
  const { t } = useI18n();
  return (
    <div>
      <span className="font-semibold">
        {ok ? '✓ ' : null}
        {t('organizer.schedulePage.generateToastSummary', {
          matches: result.matchesScheduled,
          workshops: result.workshopSessionsCreated,
        })}
      </span>
      {nothing && <p className="mt-1">{t('organizer.schedulePage.planner.generatedNothing')}</p>}
      <GenerateWarnings warnings={result.warnings} className="mt-1 space-y-0.5" />
    </div>
  );
}

const TONES = {
  ok: 'border-success/30 bg-success/10 text-success',
  look: 'border-warning/30 bg-warning/10 text-warning',
};

/** What the answer calls for: nothing placed at all, a bar to fix, or anything to say. */
function lookOf({ blockDiagnostics = [], matchesScheduled, warnings }: GenerateResult) {
  const nothing = matchesScheduled === 0 && !blockDiagnostics.some(isBlockFine);
  const toFix = nothing || blockDiagnostics.some(isBlockToFix);
  return { nothing, toFix, ok: !toFix && warnings.length === 0 };
}

/**
 * What Generate answered, above the board: the one place, since the board and the planner are drawn
 * again after it. Green when all is well. Amber when something needs a look; the line of each bar is
 * then open when a bar is to be fixed.
 */
export function GenerateAnswer({
  result,
  onDismiss,
}: {
  result: GenerateResult;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const { nothing, toFix, ok } = lookOf(result);
  const [open, setOpen] = useState(toFix);
  const lines = result.blockDiagnostics ?? [];
  return (
    <div className="px-8 pb-4">
      <div
        role="status"
        aria-live="polite"
        className={`flex items-start gap-3 rounded-lg border px-4 py-3 text-sm ${TONES[ok ? 'ok' : 'look']}`}
      >
        <AnswerText result={result} ok={ok} nothing={nothing} />
        {lines.length > 0 && <DetailsButton open={open} onClick={() => setOpen((v) => !v)} />}
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t('organizer.schedulePage.generateToastDismiss')}
          className="ml-auto"
        >
          ✕
        </button>
      </div>
      {open && lines.length > 0 && (
        <GenerateBlockLines
          diagnostics={lines}
          className="mt-2 space-y-0.5 rounded-lg border border-border bg-surface px-4 py-3 text-xs text-foreground-secondary"
        />
      )}
    </div>
  );
}

function DetailsButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onClick}
      className="text-xs font-semibold underline"
    >
      {open
        ? t('organizer.schedulePage.generateToastHideDetails')
        : t('organizer.schedulePage.generateToastShowDetails')}
    </button>
  );
}
