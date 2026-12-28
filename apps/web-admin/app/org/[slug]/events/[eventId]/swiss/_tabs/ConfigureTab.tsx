'use client';

/**
 * Generate a Swiss phase, then configure it.
 *
 * One form for both states. Before generation the fields are the POST body;
 * after it they are a PATCH, and the three the API freezes once round 2 exists
 * (`pairingMethod`, `points`, `grouping`) render disabled with the reason —
 * changing them retroactively rewrites what the rounds already played were
 * worth, so a 409 here would be the operator discovering the rule the hard way.
 */

import { useI18n } from '@myclash/next-i18n/client';
import type { OverBlock } from '@/components/OverBlockNotice';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ConfirmDialog, useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { swissFailureMessage } from '@/lib/swiss-refusal';
import { phaseNotInFormat } from '@/lib/phase-not-in-format';
import { PhaseNotInFormat } from '@/components/PhaseNotInFormat';
import type { PhaseType } from '@myclash/types/tournament-format';
import {
  swissMutate,
  type SwissConfig,
  type SwissGrouping,
  type SwissPoints,
  type UseSwissAdmin,
} from '../useSwissAdmin';
import { GroupingField, type BandPreviewPlayer } from '../_components/GroupingField';
import type { SwissStandingsWireRow } from '@myclash/types/pool-standings';
import { LifecyclePanel, WithdrawPanel } from '../_components/LifecyclePanel';
import { FormatSection } from '../_components/FormatSection';
import { TiebreakChainField } from '../_components/TiebreakChainField';

export interface Draft {
  roundCount: number;
  seedingStrategy: 'random' | 'by-rating' | 'by-pool-rank';
  sourcePhaseId: string | null;
  pairingMethod: 'fold' | 'adjacent';
  grouping: SwissGrouping;
  rankBy: 'swissPts' | 'rulesetScore';
  points: SwissPoints;
  tiebreakChain: string[];
  minRatingCoveragePercent: number | null;
}

export function ConfigureTab({
  tournamentId,
  swiss,
  isReadOnly,
  slug,
  eventId,
  onOverBlock = () => {},
}: {
  tournamentId: string;
  swiss: UseSwissAdmin;
  isReadOnly: boolean;
  slug: string;
  eventId: string;
  /** The warning at a Generate (ruling 76): the page shows it above the tabs it switches. */
  onOverBlock?: (overBlock: OverBlock) => void;
}) {
  const { t } = useI18n();

  const toast = useToast();
  const { view, reload } = swiss;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  // A Swiss phase the format does not run (S3): said with its Format tab, not in a toast. Kept
  // with its Tournament: another one chosen shows nothing of it.
  const [refused, setRefused] = useState<{ tournamentId: string; phase: PhaseType } | null>(null);
  const notInFormat = refused?.tournamentId === tournamentId ? refused.phase : null;
  const [standings, setStandings] = useState<BandPreviewPlayer[]>([]);
  const [standingsError, setStandingsError] = useState<string | null>(null);
  const [standingsAttempt, setStandingsAttempt] = useState(0);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- seeds the form from the freshly-loaded view
    if (view) setDraft(draftFrom(view.config, view.recommendedRoundCount));
  }, [view]);

  // The live band preview reads the SAME scores the pairing would.
  useEffect(() => {
    if (!view?.phaseId) return;
    const controller = new AbortController();
    // The band preview is advisory: a refused read is said in its place, and never blocks the form.
    void apiRequest<StandingsPayload>(
      getPublicApiUrl(),
      `/api/v1/tournaments/${tournamentId}/swiss-standings`,
      { signal: controller.signal },
    ).then((r) => {
      setStandingsError(
        r.ok ? null : failureMessage(r, t, t('organizer.swiss.standings.loadFailed')),
      );
      setStandings(
        (r.ok ? (r.data.rows ?? []) : []).map((row) => ({
          registrationId: row.entrantId,
          displayName: row.displayName,
          score: Number(row.stats['score'] ?? 0),
        })),
      );
    });
    return () => controller.abort();
  }, [tournamentId, view?.phaseId, standingsAttempt, t]);

  if (!view || !draft) return <p className="text-sm text-muted">{t('common.loading')}</p>;

  const hasPhase = view.phaseId !== null;
  const roundsGenerated = view.rounds.length;
  const frozen = roundsGenerated > 1;
  const finalized = Boolean(view.config?.finalized);
  const locked = isReadOnly || finalized;

  async function run(
    label: string,
    fn: () => ReturnType<typeof swissMutate>,
    onDone: (data: unknown) => void = () => {},
  ) {
    setBusy(true);
    setRefused(null);
    try {
      const result = await fn();
      if (!result.ok) {
        const missing = phaseNotInFormat(result.failure, 'swiss');
        if (missing) {
          setRefused({ tournamentId, phase: missing });
          return false;
        }
        // A coded Swiss refusal in the reader's language, else the API's own reason,
        // where this used to show `body.message` or the invented line "HTTP 409".
        const message = swissFailureMessage(
          result.failure,
          t,
          t('admin.common.somethingWentWrong'),
        );
        if (message) toast.error(message);
        return false;
      }
      toast.success(label);
      onDone(result.data);
      await reload();
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function generate(force: boolean) {
    setConfirmRegenerate(false);
    const ok = await run(
      t('organizer.swiss.configure.generated'),
      () =>
        swissMutate(`/tournaments/${tournamentId}/generate-swiss${force ? '?force=true' : ''}`, {
          method: 'POST',
          body: {
            roundCount: draft!.roundCount,
            seedingStrategy: draft!.seedingStrategy,
            sourcePhaseId: draft!.sourcePhaseId,
            pairingMethod: draft!.pairingMethod,
            grouping: draft!.grouping,
            rankBy: draft!.rankBy,
            points: draft!.points,
            tiebreakChain: draft!.tiebreakChain,
            minRatingCoveragePercent: draft!.minRatingCoveragePercent,
          },
        }),
      (data) => onOverBlock((data as { overBlock?: OverBlock } | null)?.overBlock ?? null),
    );
    if (ok) window.location.hash = '#rounds';
  }

  async function save() {
    await run(t('organizer.swiss.configure.saved'), () =>
      swissMutate(`/swiss-phases/${view!.phaseId}/config`, {
        method: 'PATCH',
        body: {
          roundCount: draft!.roundCount,
          rankBy: draft!.rankBy,
          tiebreakChain: draft!.tiebreakChain,
          minRatingCoveragePercent: draft!.minRatingCoveragePercent,
          // Only sent while still editable — the API refuses them past round 2
          // and this form disables them, so sending them anyway would 409 on a
          // value the operator never touched.
          ...(frozen
            ? {}
            : {
                pairingMethod: draft!.pairingMethod,
                grouping: draft!.grouping,
                points: draft!.points,
              }),
        },
      }),
    );
  }

  const frozenReason = frozen ? t('organizer.swiss.configure.frozenAfterRound2') : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-4">
        <FormatSection
          draft={draft}
          view={view}
          hasPhase={hasPhase}
          locked={locked}
          frozen={frozen}
          frozenReason={frozenReason}
          onChange={setDraft}
        />

        <GroupingField
          grouping={draft.grouping}
          players={standings}
          unread={standingsError}
          onRetry={() => setStandingsAttempt((n) => n + 1)}
          disabled={locked || frozen}
          disabledReason={frozenReason}
          onChange={(grouping) => setDraft({ ...draft, grouping })}
        />

        <section className="space-y-3 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
            {t('organizer.swiss.configure.rankingTitle')}
          </h2>
          <p className="text-xs text-foreground-secondary">
            {t('organizer.swiss.configure.rankingExplainer')}
          </p>
          {(['swissPts', 'rulesetScore'] as const).map((option) => (
            <label key={option} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="swiss-rankby"
                className="mt-1"
                checked={draft.rankBy === option}
                disabled={locked}
                onChange={() => setDraft({ ...draft, rankBy: option })}
              />
              <span>
                <span className="font-medium text-foreground">
                  {t(`organizer.swiss.configure.rankBy.${option}`)}
                </span>
                <span className="block text-xs text-muted">
                  {t(`organizer.swiss.configure.rankBy.${option}Hint`)}
                </span>
              </span>
            </label>
          ))}

          <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4">
            {(['win', 'draw', 'loss', 'bye'] as const).map((key) => (
              <label key={key} className="block text-xs">
                <span className="font-medium text-foreground-secondary">
                  {t(`organizer.swiss.configure.points.${key}`)}
                </span>
                <input
                  type="number"
                  value={draft.points[key]}
                  disabled={locked || frozen}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      points: { ...draft.points, [key]: Number(e.target.value) },
                    })
                  }
                  className="mt-1 w-full rounded-md border border-border px-2 py-1.5 text-sm disabled:opacity-60"
                />
                <span className="mt-1 block text-muted">
                  {t(`organizer.swiss.configure.pointsHint.${key}`)}
                </span>
              </label>
            ))}
          </div>
        </section>

        <TiebreakChainField
          chain={draft.tiebreakChain}
          disabled={locked}
          onChange={(tiebreakChain) => setDraft({ ...draft, tiebreakChain })}
        />
      </div>

      <aside className="sticky top-6 space-y-4 self-start rounded-lg border border-border bg-surface p-4">
        {notInFormat && <PhaseNotInFormat phase={notInFormat} tournamentId={tournamentId} />}
        <LifecyclePanel
          view={view}
          busy={busy}
          isReadOnly={isReadOnly}
          onGenerate={() => void generate(false)}
          onRegenerate={() => setConfirmRegenerate(true)}
          onSave={() => void save()}
          onFinalise={() =>
            void run(t('organizer.swiss.configure.finalised'), () =>
              swissMutate(`/swiss-phases/${view.phaseId}/finalise`, { method: 'POST' }),
            )
          }
          onResume={() =>
            void run(t('organizer.swiss.configure.resumed'), () =>
              swissMutate(`/swiss-phases/${view.phaseId}/resume`, { method: 'POST' }),
            )
          }
        />
        {hasPhase && (
          <Link
            href={`/org/${slug}/events/${eventId}/referees#assignments`}
            className="block w-full rounded-lg border border-border bg-surface px-4 py-2 text-center text-sm font-semibold text-foreground-secondary hover:bg-background"
          >
            {t('organizer.swiss.configure.assignReferees')}
          </Link>
        )}
        <WithdrawPanel
          view={view}
          busy={busy || locked}
          onWithdraw={(registrationId) =>
            void run(t('organizer.swiss.configure.withdrawn'), () =>
              swissMutate(`/swiss-phases/${view.phaseId}/withdraw`, {
                method: 'POST',
                body: { registrationId },
              }),
            )
          }
          onReinstate={(registrationId) =>
            void run(t('organizer.swiss.configure.reinstated'), () =>
              swissMutate(`/swiss-phases/${view.phaseId}/reinstate`, {
                method: 'POST',
                body: { registrationId },
              }),
            )
          }
        />
      </aside>

      <ConfirmDialog
        cancelLabel={t('actions.cancel')}
        open={confirmRegenerate}
        title={t('organizer.swiss.configure.regenerateTitle')}
        description={t('organizer.swiss.configure.regenerateBody')}
        confirmLabel={t('organizer.swiss.configure.regenerateConfirm')}
        danger
        busy={busy}
        onCancel={() => setConfirmRegenerate(false)}
        onConfirm={() => void generate(true)}
      />
    </div>
  );
}

interface StandingsPayload {
  rows: SwissStandingsWireRow[];
}

function draftFrom(config: SwissConfig | null, recommended: number): Draft {
  return {
    roundCount: config?.roundCount ?? recommended,
    seedingStrategy: config?.seedingStrategy ?? 'random',
    sourcePhaseId: config?.sourcePhaseId ?? null,
    pairingMethod: config?.pairingMethod ?? 'fold',
    grouping: config?.grouping ?? { kind: 'points' },
    rankBy: config?.rankBy ?? 'swissPts',
    points: config?.points ?? { win: 3, draw: 1, loss: 0, bye: 3 },
    tiebreakChain: config?.tiebreakChain ?? ['buchholz', 'sonnebornBerger', 'rulesetChain'],
    minRatingCoveragePercent: config?.minRatingCoveragePercent ?? null,
  };
}
