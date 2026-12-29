'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import {
  DEFAULT_PENALTY_RULESET_FORM_VALUES,
  PenaltyRulesetForm,
  type PenaltyRulesetFormValue,
} from '../../../../../src/components/rulesets/PenaltyRulesetForm';
import { getPublicApiUrl } from '@/lib/api-url';
import { BackLink } from '@/components/BackLink';

const apiUrl = getPublicApiUrl();

/** A ruleset made here belongs to no club and is there for every club, so it starts shared. */
export default function NewPenaltyRulesetPage() {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initial: PenaltyRulesetFormValue = {
    name: '',
    description: '',
    code: '',
    version: '1.0.0',
    accumulationScope: 'match',
    publicVisibility: true,
    entries: [],
    ...DEFAULT_PENALTY_RULESET_FORM_VALUES,
  };

  return (
    <main className="max-w-5xl p-8">
      <BackLink
        href="/admin/rulesets/penalty"
        label={t('admin.rulesets.backToList')}
        className="mb-2"
      />
      <h1 className="mb-1 font-display font-bold text-2xl sm:text-3xl text-foreground">
        {t('admin.penaltyRulesets.createTitle')}
      </h1>
      <p className="mb-6 text-sm text-muted">{t('admin.penaltyRulesets.createDescription')}</p>

      {error && (
        <div className="mb-4 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}

      <PenaltyRulesetForm
        initial={initial}
        busy={busy}
        submitLabel={t('admin.penaltyRulesets.createButton')}
        onSubmit={(data) => {
          void (async () => {
            setBusy(true);
            setError(null);
            const r = await apiRequest<{ id: string }>(apiUrl, '/api/v1/penalty-rulesets', {
              method: 'POST',
              body: { ownerOrganizationId: null, ...data },
            });
            if (!r.ok) {
              const message = failureMessage(r, t, t('admin.rulesets.actionFailed'));
              if (message) setError(message);
              setBusy(false);
              return;
            }
            router.push(`/admin/rulesets/penalty/${r.data.id}/edit`);
          })();
        }}
        onCancel={() => router.push('/admin/rulesets/penalty')}
      />
    </main>
  );
}
