'use client';

import { useI18n, type Translator } from '@myclash/next-i18n/client';
import type { FitProposal, PartOver, SuggestConfig } from '@myclash/types';
import { displayName } from '@/lib/block-name';

function duration(minutes: number, t: Translator): string {
  const hours = Math.floor(minutes / 60);
  const rest = String(minutes % 60);
  return hours === 0
    ? t('organizer.schedulePage.planner.over.minutes', { minutes: rest })
    : t('organizer.schedulePage.planner.over.hours', { hours, minutes: rest.padStart(2, '0') });
}

/** Each change in words, its key written whole so the i18n sweep sees it. */
function changeOf({ step, value }: FitProposal['changes'][number], t: Translator): string {
  switch (step) {
    case 'day_start':
      return t('organizer.schedulePage.planner.fit.dayStart', { value });
    case 'day_end':
      return t('organizer.schedulePage.planner.fit.dayEnd', { value });
    case 'lunch':
      return t('organizer.schedulePage.planner.fit.lunch', { value });
    case 'breaks':
      return t('organizer.schedulePage.planner.fit.breaks', { value });
    case 'pool_rest':
      return t('organizer.schedulePage.planner.fit.poolRest', { value });
    case 'pool_bouts':
      return t('organizer.schedulePage.planner.fit.poolBouts', { value });
    case 'swiss_bouts':
      return t('organizer.schedulePage.planner.fit.swissBouts', { value });
    case 'elimination_bouts':
      return t('organizer.schedulePage.planner.fit.eliminationBouts', { value });
    case 'finals_bouts':
      return t('organizer.schedulePage.planner.fit.finalsBouts', { value });
  }
}

/** The ways to make it fit, each with "Apply": the numbers go in the sheet, and the day is planned again. */
function FitProposals({
  proposals,
  disabled,
  onApply,
}: {
  proposals: FitProposal[];
  disabled: boolean;
  onApply: (sheet: SuggestConfig) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      {proposals.length > 0 && (
        <p className="mt-3 font-semibold">{t('organizer.schedulePage.planner.fit.title')}</p>
      )}
      <ul className="mt-1 space-y-1">
        {proposals.map((proposal) => {
          const changes = proposal.changes.map((change) => changeOf(change, t)).join(' + ');
          const time = duration(proposal.gives, t);
          return (
            <li key={changes} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {changes}
                {' · '}
                {proposal.enough
                  ? t('organizer.schedulePage.planner.fit.enough')
                  : t('organizer.schedulePage.planner.fit.gives', { time })}
              </span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onApply(proposal.sheet)}
                aria-label={t('organizer.schedulePage.planner.fit.applyAria', { changes })}
                className="rounded-md border border-border bg-surface px-2 py-1 text-xs font-medium text-foreground hover:bg-background disabled:opacity-50"
              >
                {t('organizer.schedulePage.planner.fit.apply')}
              </button>
            </li>
          );
        })}
      </ul>
      {!proposals.some((proposal) => proposal.enough) && (
        <p className="mt-2">{t('organizer.schedulePage.planner.fit.notEnough')}</p>
      )}
    </>
  );
}

/**
 * What the Event's days cannot hold, after a Suggest: how much time is missing, then each part left
 * out of the programme and each bar cut short, and the ways to make it fit. Nothing when all of it
 * fits. `proposals` is null once the sheet has changed: they were worked out on the old numbers.
 */
export function SuggestOver({
  over,
  proposals,
  disabled,
  onApply,
}: {
  over: PartOver[];
  proposals: FitProposal[] | null;
  disabled: boolean;
  onApply: (sheet: SuggestConfig) => void;
}) {
  const { t } = useI18n();
  if (over.length === 0) return null;
  const total = over.reduce((sum, part) => sum + part.minutes, 0);
  return (
    <div
      role="status"
      className="bg-warning/10 border border-warning/30 text-warning rounded-lg px-4 py-3 text-sm mb-4"
    >
      <p className="font-semibold">
        {t('organizer.schedulePage.planner.over.title', { time: duration(total, t) })}
      </p>
      <ul className="mt-1 space-y-0.5">
        {over.map((part) => {
          const values = {
            part: displayName({ ...part, blockType: 'competition', label: null }, t),
            time: duration(part.minutes, t),
          };
          return (
            <li key={[part.competitionId, part.competitionPhase, part.competitionRound].join()}>
              {part.leftOut
                ? t('organizer.schedulePage.planner.over.leftOut', values)
                : t('organizer.schedulePage.planner.over.cutShort', values)}
            </li>
          );
        })}
      </ul>
      {proposals && <FitProposals proposals={proposals} disabled={disabled} onApply={onApply} />}
    </div>
  );
}
