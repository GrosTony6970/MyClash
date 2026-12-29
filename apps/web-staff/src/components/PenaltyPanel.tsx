'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { useStepGuard } from '../hooks/use-step-guard';
import type { MatchScoringData } from '../hooks/useMatchScoringData';
import type { PenaltyCard, PenaltyRulesetEntry } from '../hooks/usePenalties';
import { groupLabelOf, searchedEntries } from '../lib/penalty-entries';
import { CARD_CHIP_COLOR } from './card-chip';
import { ReadFailed } from './ReadFailed';

interface PenaltyPanelProps {
  scoring: Pick<MatchScoringData, 'ruleset' | 'catalogue' | 'readEventsAgain' | 'resolveCard'>;
  sideId: string | null;
  /** The bout's penalty list, in its own order. */
  entries: PenaltyRulesetEntry[];
  query: string;
  onQuery: (query: string) => void;
  disabled: boolean;
  /** The rows come up under the finger that opened the list: a tap too soon picks nothing. */
  guarded: ReturnType<typeof useStepGuard>;
  onPick: (entry: PenaltyRulesetEntry) => void;
}

/**
 * The whole penalty list of one side, with its search. It stands in the PLACE of that side's hits
 * (`ScoringColumn`), not in a window: a window stops the Space key, and a laptop must be able to
 * pause the clock while the list is open. The score, the clock and the other side stay in sight.
 */
export function PenaltyPanel(props: PenaltyPanelProps) {
  const { scoring, sideId, entries, query, onQuery, disabled, guarded, onPick } = props;
  const { t } = useI18n();
  return (
    <>
      <input
        data-testid="penalty-search"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder={t('scoring.lice.penaltySearch')}
        aria-label={t('scoring.lice.penaltySearch')}
        className="min-h-[44px] w-full shrink-0 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-warning"
      />
      {/* As the hits: the list takes the height that is left, and scrolls inside it. With the
          search it asks for no more than two rows of hits (170px): the page must not grow when the
          list opens, or "Back to hits" leaves the screen of a laptop. */}
      <div className="relative min-h-[118px] flex-1">
        <div className="absolute inset-0 space-y-1.5 overflow-y-auto pr-1">
          <NothingToPick {...props} />
          {searchedEntries(entries, query)
            .slice(0, 30)
            .map((entry) => (
              <PenaltyEntryRow
                key={entry.id}
                entry={entry}
                groupLabel={groupLabelOf(
                  scoring.ruleset?.group_names,
                  entry.group_number,
                  t('scoring.penalties.group'),
                )}
                disabled={disabled}
                card={scoring.resolveCard(entry, sideId)}
                press={guarded(() => onPick(entry))}
              />
            ))}
        </div>
      </div>
    </>
  );
}

/** Why the list shows no row: not read, empty, or nothing found. */
function NothingToPick({ scoring, entries, query }: PenaltyPanelProps) {
  const { t } = useI18n();
  if (scoring.catalogue === 'missing') {
    return (
      <ReadFailed message={t('scoring.lice.penaltiesUnread')} onRetry={scoring.readEventsAgain} />
    );
  }
  if (scoring.catalogue === 'read' && entries.length === 0) {
    return <p className="py-3 text-center text-sm text-muted">{t('scoring.lice.penaltiesNone')}</p>;
  }
  if (entries.length > 0 && searchedEntries(entries, query).length === 0) {
    return (
      <p data-testid="penalty-no-match" className="py-3 text-center text-sm text-muted">
        {t('scoring.lice.penaltiesNoMatch', { query: query.trim() })}
      </p>
    );
  }
  return null;
}

function PenaltyEntryRow({
  entry,
  groupLabel,
  disabled,
  press,
  card,
}: {
  entry: PenaltyRulesetEntry;
  groupLabel: string;
  disabled: boolean;
  press: ReturnType<ReturnType<typeof useStepGuard>>;
  /** Resolved by the caller — see `resolveCard` in useMatchScoringData. */
  card: PenaltyCard | undefined;
}) {
  return (
    <button
      type="button"
      data-testid="penalty-entry-button"
      data-entry-id={entry.id}
      disabled={disabled}
      {...press}
      className="flex min-h-[44px] w-full items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-left text-sm hover:border-warning disabled:opacity-40"
    >
      <span className="min-w-0 flex-1">
        <span className="font-semibold text-foreground">
          {entry.ref_number}. {entry.short_name}
        </span>
        <span className="block truncate text-xs text-muted">
          <span className="mr-1.5 rounded bg-border px-1 py-0.5 font-semibold text-foreground-secondary">
            {groupLabel}
          </span>
          {entry.description}
        </span>
      </span>
      {card && (
        <span className={`inline-block h-5 w-5 shrink-0 rounded ${CARD_CHIP_COLOR[card]}`} />
      )}
    </button>
  );
}
