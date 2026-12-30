'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { DEFAULT_FORMULA_CONSTANTS } from '@myclash/rulesets';
import type {
  BucketDiff,
  FormulaConstants,
  FormulaNode,
  RankingRule,
  RulesetMetadata,
  Target,
  Tiebreaker,
} from '@myclash/rulesets';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureCode, failureMessage } from '@myclash/api-client';
import { RULESET_VERSION_IN_USE_CODE } from '@myclash/types/rules-change';
import {
  RulesetForm,
  type RulesetFormValue,
} from '../../../../../../../src/components/rulesets/RulesetForm';
import {
  rulesetFormInitial,
  type RulesetRowLike,
} from '../../../../../../../src/components/rulesets/ruleset-form-initial';
import { ForkLineagePanel } from '../../../../../../../src/components/rulesets/LineageLamps';
import { rulesetEditorKind } from '../../../../../../../src/components/rulesets/ruleset-kind';
import { rulesetUpdateBody } from '../../../../../../../src/components/rulesets/coded-ruleset-body';
import { getPublicApiUrl } from '@/lib/api-url';
import { matchFormatRefusalMessage } from '@/lib/rules-change-refusal';
import { BackLink } from '@/components/BackLink';

const apiUrl = getPublicApiUrl();

interface OrgCustomRulesetDetail {
  id: string;
  code: string;
  version: string;
  name: string;
  description: string | null;
  status: 'draft' | 'published' | 'archived';
  is_system: boolean;
  owner_organization_id: string | null;
  score_formula: FormulaNode | Record<string, never>;
  constants: Partial<FormulaConstants> | null;
  tiebreakers: Tiebreaker[];
  match_format_defaults: RulesetRowLike['match_format_defaults'];
  double_penalty_formula: RulesetRowLike['double_penalty_formula'];
  has_pool_draws: boolean;
  targets: Target[] | null;
  has_afterblow: boolean | null;
  afterblow_mode: 'full' | 'deductive' | null;
  afterblow_valuation: 'fixed' | 'weighted' | null;
  afterblow_fixed_value: number | null;
  /** Set on a coded fork ("Customise this format"): the built-in it reuses. */
  base_code: string | null;
  /**
   * Server-computed lineage vs that base. Deliberately NOT derived here: the
   * client only ever sees raw columns, and a built-in's `tf_config` holds just
   * the super-admin overrides while a fork's holds a full parsed config — so
   * diffing them client-side reported a ranking change (and fired the
   * "placings no longer match" guardrail) on forks that scored identically.
   * The server projects both sides' EFFECTIVE behaviour instead.
   */
  lineage: { base: string; diff: BucketDiff } | null;
  /** A coded ruleset's own values (TF v1's platform-admin changes, a fork's
   *  whole config) — the CANONICAL store of its match format + dials. Omitting
   *  this field was the bug where the org view of TF v1 showed the editor's own
   *  fallbacks instead of the configured values. */
  tf_config: RulesetRowLike['tf_config'];
  submitted_for_review_at: string | null;
  rejected_reason: string | null;
  public_visibility: boolean;
  /** For is_system rows: the coded ranking chain + metadata (incl. the score
   *  formula), hydrated by the org list endpoint so the read-only "System
   *  ruleset details" panel renders for built-ins like TF v1. */
  systemRankingChain?: RankingRule[];
  systemMetadata?: RulesetMetadata;
}

/**
 * Edit an org-owned scoring ruleset. PATCH goes through the org-scoped
 * controller (which gates by org-admin + ownership). System rulesets
 * (TF v1, built-ins) open read-only — including TF v1's internals so
 * organisers see exactly what the super-admin configured.
 */
export default function OrgEditScoringRulesetPage() {
  const params = useParams<{ slug: string; id: string }>();
  const slugForLink = params.slug ?? '';
  const router = useRouter();
  const { t } = useI18n();

  const [orgId, setOrgId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initial, setInitial] = useState<
    | (RulesetFormValue & {
        code: string;
        /** The row's tf_config, which a coded Save writes back with only its changes applied. */
        storedTfConfig: RulesetRowLike['tf_config'];
        systemRankingChain?: RankingRule[];
        systemMetadata?: RulesetMetadata;
      })
    | null
  >(null);
  const [submissionBanner, setSubmissionBanner] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  // A coded fork reuses a built-in's algorithm. We show the computed lineage
  // lamps as a header, then the coded editor (winBonus/targets) below — an
  // editable fork opens in the right editor, not the empty formula one. forkOf
  // holds the base's human name, forkDiff the per-bucket diff, forkBaseCode the
  // base engine (drives the coded editor + the tf_config submit mapping).
  const [forkOf, setForkOf] = useState<string | null>(null);
  const [forkDiff, setForkDiff] = useState<BucketDiff | null>(null);
  const [forkBaseCode, setForkBaseCode] = useState<string | null>(null);

  // Resolve org id once. A refused resolve has to be said out loud: the read
  // below is gated on `orgId`, so swallowing it left the page on "Loading…"
  // with nothing to explain it.
  useEffect(() => {
    if (!params.slug) return;
    let cancelled = false;
    void apiRequest<{ id: string }>(
      apiUrl,
      `/api/v1/organizations/slug/${encodeURIComponent(params.slug)}`,
    ).then((r) => {
      if (cancelled) return;
      if (r.ok) {
        setOrgId(r.data.id);
        return;
      }
      const message = failureMessage(r, t, t('admin.rulesets.loadOneError'));
      if (message) setError(message);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [params.slug, t]);

  // Fetch the row from the org catalog (system + public + own) and find it by
  // id. The owner-gated detail endpoint can't return built-ins/shared rows, so
  // the list is the only org-visible source — which also lets us open those
  // read-only as a "View".
  useEffect(() => {
    if (!orgId || !params.id) return;
    let cancelled = false;
    void apiRequest<OrgCustomRulesetDetail[]>(
      apiUrl,
      `/api/v1/organizations/${orgId}/custom-rulesets`,
    )
      .then((r) => {
        if (cancelled) return;
        if (!r.ok) {
          const message = failureMessage(r, t, t('admin.rulesets.loadOneError'));
          if (message) setError(message);
          return;
        }
        const data = r.data.find((row) => row.id === params.id);
        // The list loaded and this id is not in it — the org cannot see this
        // ruleset. Nothing came from the API to quote, so the screen's own
        // sentence is all there is.
        if (!data) {
          setError(t('admin.rulesets.loadOneError'));
          return;
        }
        if (data.base_code) {
          // Read the server-computed lineage lamps (a header above the editable
          // coded form), and remember the base engine so the form renders the
          // coded editor and the submit maps into tf_config.
          setForkOf(data.lineage?.base ?? data.base_code);
          setForkDiff(data.lineage?.diff ?? null);
          setForkBaseCode(data.base_code);
        }
        const formula =
          data.score_formula && 'type' in (data.score_formula as object)
            ? (data.score_formula as FormulaNode)
            : null;
        setInitial({
          code: data.code,
          name: data.name,
          description: data.description ?? '',
          version: data.version,
          scoreFormula: formula,
          constants: { ...DEFAULT_FORMULA_CONSTANTS, ...(data.constants ?? {}) },
          tiebreakers: data.tiebreakers ?? [],
          // Same hydration as the super-admin page: TF v1 reads tf_config.*
          // (Points cap its match format only), custom rulesets the flat columns.
          ...rulesetFormInitial(data),
          storedTfConfig: data.tf_config,
          systemRankingChain: data.systemRankingChain,
          systemMetadata: data.systemMetadata,
        });
        // Built-in or another org's shared ruleset → view-only (opened via the
        // list "View" action). The organiser can Clone it to get an editable
        // copy. Pending-review / already-public own rows are also read-only.
        if (data.is_system || data.owner_organization_id !== orgId) {
          setSubmissionBanner(t('admin.rulesets.viewOnlyBanner'));
          setReadOnly(true);
        } else if (data.submitted_for_review_at) {
          setSubmissionBanner(t('admin.rulesets.submissionPendingBanner'));
          setReadOnly(true);
        } else if (data.public_visibility) {
          setSubmissionBanner(t('admin.rulesets.submissionApprovedBanner'));
          setReadOnly(true);
        } else if (data.rejected_reason) {
          setSubmissionBanner(
            `${t('admin.rulesets.submissionRejectedBanner')}: ${data.rejected_reason}`,
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, params.id, t]);

  return (
    <main className="mx-auto w-full max-w-4xl p-8">
      <BackLink
        href={`/org/${slugForLink}/rulesets/scoring`}
        label={t('admin.rulesets.backToList')}
        className="mb-2"
      />
      <h1 className="mb-1 font-display font-bold text-2xl sm:text-3xl text-foreground">
        {t('admin.rulesets.editTitle')}
      </h1>
      <p className="mb-6 text-sm text-muted">{t('admin.rulesets.editDescription')}</p>

      {error && (
        <div className="mb-4 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}

      {submissionBanner && (
        <div
          className={`mb-4 rounded-md border px-4 py-3 text-sm ${
            readOnly
              ? 'border-warning/30 bg-warning/10 text-warning'
              : 'border-danger/30 bg-danger/10 text-danger'
          }`}
        >
          {submissionBanner}
        </div>
      )}

      {loading || !initial ? (
        <p className="text-sm text-muted">{t('admin.rulesets.loading')}</p>
      ) : (
        <>
          {forkOf && (
            <div className="mb-6">
              <ForkLineagePanel base={forkOf} diff={forkDiff} />
            </div>
          )}
          <RulesetForm
            initial={initial}
            validateUrl={
              orgId ? `${apiUrl}/api/v1/organizations/${orgId}/custom-rulesets/validate` : undefined
            }
            code={initial.code}
            baseCode={forkBaseCode}
            tfInternalsTitle={t('admin.rulesets.tfV1InternalsTitleOrg')}
            disabled={readOnly}
            busy={busy}
            // Read-only system ruleset details (score formula + tie-breakers) for
            // built-ins like TF v1, hydrated by the org list endpoint.
            systemMetadata={initial.systemMetadata}
            systemRankingChain={initial.systemRankingChain}
            submitLabel={t('admin.rulesets.saveAction')}
            onSubmit={(data) =>
              void (async () => {
                if (!orgId) return;
                setBusy(true);
                setError(null);
                // A coded fork's edits land in tf_config (the coded engine's
                // tunables), plus changed targets in the flat grammar column so
                // the lineage lamp and grammar resolver stay current. A formula
                // ruleset sends the flat shape as before.
                const body = rulesetUpdateBody(
                  rulesetEditorKind(initial.code, forkBaseCode),
                  initial,
                  data,
                );
                const r = await apiRequest(
                  apiUrl,
                  `/api/v1/organizations/${orgId}/custom-rulesets/${params.id}`,
                  { method: 'PATCH', body },
                );
                if (!r.ok) {
                  // Only a super admin can publish a new version: a club changes a copy.
                  const message =
                    (failureCode(r) === RULESET_VERSION_IN_USE_CODE
                      ? t('admin.rulesets.versionInUse')
                      : null) ??
                    matchFormatRefusalMessage(r, t) ??
                    failureMessage(r, t, t('admin.rulesets.actionFailed'));
                  if (message) setError(message);
                  setBusy(false);
                  return;
                }
                router.push(`/org/${slugForLink}/rulesets/scoring`);
              })()
            }
            onCancel={() => router.push(`/org/${slugForLink}/rulesets/scoring`)}
          />
        </>
      )}
    </main>
  );
}
