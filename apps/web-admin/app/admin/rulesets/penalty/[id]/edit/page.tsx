'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import {
  DEFAULT_PENALTY_RULESET_FORM_VALUES,
  PenaltyRulesetForm,
  type AccumulationScope,
  type BlackCardForfeitScope,
  type PenaltyRulesetFormValue,
} from '../../../../../../src/components/rulesets/PenaltyRulesetForm';
import { PenaltyVersionHistory } from '../../../../../../src/components/rulesets/PenaltyVersionHistory';
import type { ForfeitRules } from '@myclash/types/forfeit-rules';
import { getPublicApiUrl } from '@/lib/api-url';
import { BackLink } from '@/components/BackLink';

const apiUrl = getPublicApiUrl();

interface PenaltyRulesetDetail {
  id: string;
  code: string;
  version: string;
  name: string;
  description: string | null;
  built_in: boolean;
  public_visibility: boolean;
  /** Soft-archive timestamp (mig 0153): set when delisted while still referenced. */
  archived_at: string | null;
  accumulation_scope: AccumulationScope;
  yellow_card_points?: number | null;
  red_card_points?: number | null;
  black_card_points?: number | null;
  first_black_card_forfeit?: BlackCardForfeitScope | null;
  second_black_card_forfeit?: BlackCardForfeitScope | null;
  forfeit_rules: ForfeitRules;
  group_names?: Record<string, string> | null;
  penalty_ruleset_entries: Array<{
    id: string;
    group_number: number;
    ref_number: string;
    short_name: string;
    description: string;
    sanctions: Array<'yellow' | 'red' | 'black'>;
    sort_order: number;
  }>;
}

export default function EditPenaltyRulesetPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { t } = useI18n();
  const id = params.id;

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initial, setInitial] = useState<
    (PenaltyRulesetFormValue & { builtIn: boolean; archived: boolean }) | null
  >(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void apiRequest<PenaltyRulesetDetail>(apiUrl, `/api/v1/penalty-rulesets/${id}`)
      .then((r) => {
        if (cancelled) return;
        if (!r.ok) {
          const message = failureMessage(r, t, t('admin.penaltyRulesets.loadError'));
          if (message) setError(message);
          return;
        }
        const data = r.data;
        const sorted = [...(data.penalty_ruleset_entries ?? [])].sort(
          (a, b) => a.sort_order - b.sort_order,
        );
        setInitial({
          name: data.name,
          description: data.description ?? '',
          code: data.code,
          version: data.version,
          accumulationScope: data.accumulation_scope,
          publicVisibility: data.public_visibility,
          entries: sorted.map((e) => ({
            groupNumber: e.group_number,
            refNumber: e.ref_number,
            shortName: e.short_name,
            description: e.description,
            sanctions: e.sanctions,
          })),
          yellowCardPoints:
            data.yellow_card_points ?? DEFAULT_PENALTY_RULESET_FORM_VALUES.yellowCardPoints,
          redCardPoints: data.red_card_points ?? DEFAULT_PENALTY_RULESET_FORM_VALUES.redCardPoints,
          blackCardPoints:
            data.black_card_points ?? DEFAULT_PENALTY_RULESET_FORM_VALUES.blackCardPoints,
          firstBlackCardForfeit:
            data.first_black_card_forfeit ??
            DEFAULT_PENALTY_RULESET_FORM_VALUES.firstBlackCardForfeit,
          secondBlackCardForfeit:
            data.second_black_card_forfeit ??
            DEFAULT_PENALTY_RULESET_FORM_VALUES.secondBlackCardForfeit,
          forfeitRules: data.forfeit_rules,
          groupNames: data.group_names ?? {},
          builtIn: data.built_in,
          archived: Boolean(data.archived_at),
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, t]);

  return (
    <main className="max-w-[110rem] p-8">
      <BackLink
        href="/admin/rulesets/penalty"
        label={t('admin.rulesets.backToList')}
        className="mb-2"
      />
      <h1 className="mb-1 font-display font-bold text-2xl sm:text-3xl text-foreground">
        {t('admin.penaltyRulesets.editTitle')}
      </h1>
      <p className="mb-6 text-sm text-muted">{t('admin.penaltyRulesets.editDescription')}</p>

      {error && (
        <div className="mb-4 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}

      {loading || !initial ? (
        <p className="text-sm text-muted">{t('admin.rulesets.loading')}</p>
      ) : (
        <>
          {initial.builtIn && (
            <div className="mb-4 rounded-md border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
              {t('admin.penaltyRulesets.builtInSuperAdminBanner')}
            </div>
          )}
          {/* Reachable by direct URL even though the list now offers View here. */}
          {initial.archived && (
            <div className="mb-4 rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning">
              {t('admin.penaltyRulesets.archivedReadOnlyBanner')}
            </div>
          )}
          <PenaltyRulesetForm
            initial={initial}
            disabled={initial.archived}
            codeLocked
            busy={busy}
            submitLabel={t('admin.rulesets.saveAction')}
            onSubmit={(data) => {
              void (async () => {
                setBusy(true);
                setError(null);
                const r = await apiRequest(apiUrl, `/api/v1/penalty-rulesets/${id}`, {
                  method: 'PATCH',
                  body: {
                    name: data.name,
                    description: data.description,
                    accumulationScope: data.accumulationScope,
                    publicVisibility: data.publicVisibility,
                    entries: data.entries,
                    yellowCardPoints: data.yellowCardPoints,
                    redCardPoints: data.redCardPoints,
                    blackCardPoints: data.blackCardPoints,
                    firstBlackCardForfeit: data.firstBlackCardForfeit,
                    secondBlackCardForfeit: data.secondBlackCardForfeit,
                    forfeitRules: data.forfeitRules,
                    groupNames: data.groupNames,
                  },
                });
                if (!r.ok) {
                  const message = failureMessage(r, t, t('admin.rulesets.actionFailed'));
                  if (message) setError(message);
                  setBusy(false);
                  return;
                }
                router.push('/admin/rulesets/penalty');
              })();
            }}
            onCancel={() => router.push('/admin/rulesets/penalty')}
          />
          {!initial.builtIn && (
            <PenaltyVersionHistory rulesetId={id} currentVersion={initial.version} />
          )}
        </>
      )}
    </main>
  );
}
