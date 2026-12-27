'use client';

/**
 * Entrants exactly level in the final ranking, and the organiser's answer (operator, 2026-12-27): who
 * comes first, or that they share the place, down to the last place. Until each run is answered there
 * is no final ranking, for anybody. An answer can be changed.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import type { FinalRankingAnswer, LevelRun } from '@myclash/types';
import { getPublicApiUrl } from '@/lib/api-url';

type Read = { runs: LevelRun[] } | { refused: ApiFailure };

/** The runs of a Tournament that is over, read again with its ranking; null until they are read. */
function useLevelRuns(tournamentId: string, answer: FinalRankingAnswer): Read | null {
  const [read, setRead] = useState<Read | null>(null);
  const over = answer.decided || answer.waitsForOrganiser === true;
  useEffect(() => {
    if (!over) return;
    const controller = new AbortController();
    const path = `/api/v1/tournaments/${tournamentId}/level-runs`;
    const init = { signal: controller.signal };
    void apiRequest<{ runs: LevelRun[] }>(getPublicApiUrl(), path, init).then((r) => {
      if (!controller.signal.aborted) setRead(r.ok ? { runs: r.data.runs } : { refused: r });
    });
    return () => controller.abort();
  }, [tournamentId, answer, over]);
  return over ? read : null;
}

export function LevelRuns({
  tournamentId,
  answer,
  onAnswered,
}: {
  tournamentId: string;
  /** The ranking on screen. */
  answer: FinalRankingAnswer;
  onAnswered: () => void;
}) {
  const { t } = useI18n();
  const read = useLevelRuns(tournamentId, answer);
  if (!read) return null;
  // Nothing waits: whoever may not answer needs no line about it.
  if ('refused' in read)
    return answer.waitsForOrganiser ? <Refused refused={read.refused} /> : null;
  if (read.runs.length === 0) return null;
  return (
    <section aria-label={t('organizer.finalRanking.level.title')} className="mb-6 space-y-3">
      <h2 className="font-display text-lg font-bold">{t('organizer.finalRanking.level.title')}</h2>
      {answer.waitsForOrganiser && (
        <p role="status" className="text-sm text-warning">
          {t('organizer.finalRanking.level.waits')}
        </p>
      )}
      {read.runs.map((run) => (
        // A new order is a new card: what was moved on the old one is dropped.
        <RunCard
          key={`${run.state}-${run.sides.map((side) => side.entrantId).join()}`}
          run={run}
          tournamentId={tournamentId}
          onAnswered={onAnswered}
        />
      ))}
    </section>
  );
}

function Refused({ refused }: { refused: ApiFailure }) {
  const { t } = useI18n();
  return (
    <p
      role="status"
      className="mb-4 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning"
    >
      {refused.kind === 'http' && refused.status === 403
        ? t('organizer.finalRanking.level.adminOnly')
        : failureMessage(refused, t, t('organizer.finalRanking.level.loadFailed'))}
    </p>
  );
}

function usePlacesAnswer(tournamentId: string, onAnswered: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(groups: string[][]) {
    setSaving(true);
    setError(null);
    const path = `/api/v1/tournaments/${tournamentId}/level-picks`;
    const body = { kind: 'places', groups };
    const r = await apiRequest(getPublicApiUrl(), path, { method: 'POST', body });
    setSaving(false);
    const changed = !r.ok && r.kind === 'http' && r.code === 'level_run_changed';
    // A toast: the card goes with the list it was drawn from.
    if (changed) toast.error(t('organizer.finalRanking.level.changed'));
    else if (!r.ok) setError(failureMessage(r, t, t('organizer.finalRanking.level.failed')));
    // Saved, or the list on screen is an old one: both are read again.
    if (r.ok || changed) onAnswered();
  }
  return { save, saving, error };
}

const sideLabel = ({ fighterName, clubAbbrev }: LevelRun['sides'][number]) =>
  clubAbbrev ? `${fighterName} (${clubAbbrev})` : fighterName;

function RunCard({
  run,
  tournamentId,
  onAnswered,
}: {
  run: LevelRun;
  tournamentId: string;
  onAnswered: () => void;
}) {
  const { t } = useI18n();
  const [sides, setSides] = useState(run.sides);
  const [changing, setChanging] = useState(run.state === 'open');
  const { save, saving, error } = usePlacesAnswer(tournamentId, onAnswered);
  const ids = sides.map((side) => side.entrantId);
  const up = (i: number) =>
    setSides([...sides.slice(0, i - 1), sides[i]!, sides[i - 1]!, ...sides.slice(i + 1)]);
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <h3 className="text-sm font-semibold">
        {t('organizer.finalRanking.level.fromPlace', { place: run.place })}
        {run.state === 'shared' && ` · ${t('organizer.finalRanking.level.stateShared')}`}
        {run.state === 'ordered' && ` · ${t('organizer.finalRanking.level.stateOrdered')}`}
      </h3>
      <SideList
        sides={sides}
        placeOf={(i) => (run.state === 'shared' && !changing ? run.place : run.place + i)}
        onUp={changing && !saving ? up : null}
      />
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {changing ? (
          <>
            <CardButton main disabled={saving} onClick={() => void save(ids.map((id) => [id]))}>
              {t('organizer.finalRanking.level.saveOrder')}
            </CardButton>
            <CardButton disabled={saving} onClick={() => void save([ids])}>
              {t('organizer.finalRanking.level.share', { place: run.place })}
            </CardButton>
          </>
        ) : (
          <CardButton onClick={() => setChanging(true)}>
            {t('organizer.finalRanking.level.change')}
          </CardButton>
        )}
      </div>
    </div>
  );
}

function SideList({
  sides,
  placeOf,
  onUp,
}: {
  sides: LevelRun['sides'];
  placeOf: (index: number) => number;
  /** Moves the side at this index one place up; null while the order cannot change. */
  onUp: ((index: number) => void) | null;
}) {
  const { t } = useI18n();
  return (
    <ol className="mt-2 space-y-1">
      {sides.map((side, i) => (
        <li key={side.entrantId} className="flex items-center gap-3 text-sm">
          <span className="w-8 text-right font-mono tabular-nums text-muted">{placeOf(i)}</span>
          <span className="min-w-0 flex-1 truncate">{sideLabel(side)}</span>
          {onUp && i > 0 && (
            <button
              type="button"
              onClick={() => onUp(i)}
              aria-label={t('organizer.finalRanking.level.moveUp', { name: sideLabel(side) })}
              className="rounded-md border border-border px-2 py-1 text-xs font-semibold hover:bg-background"
            >
              ↑
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}

function CardButton({
  main = false,
  disabled = false,
  onClick,
  children,
}: {
  main?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const look = main
    ? 'bg-accent text-accent-foreground'
    : 'border border-border hover:bg-background';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-50 ${look}`}
    >
      {children}
    </button>
  );
}
