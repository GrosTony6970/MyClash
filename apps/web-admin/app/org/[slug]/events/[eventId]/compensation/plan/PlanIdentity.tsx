'use client';

import { useState } from 'react';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import type { CompensationPlan } from '@myclash/types';

function TextBox(props: {
  label: string;
  value: string;
  maxLength: number;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {props.label}
      <input
        value={props.value}
        maxLength={props.maxLength}
        onChange={(e) => props.onChange(e.target.value)}
        className="border border-border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
      />
    </label>
  );
}

/** The three boxes, and what of them differs from the plan. */
function usePlanBoxes(plan: CompensationPlan) {
  const [name, setName] = useState(plan.name);
  const [description, setDescription] = useState(plan.description ?? '');
  const [isPublic, setIsPublic] = useState(plan.publicVisibility);
  // Only what changed: the plan is the club's, and another organiser can have changed the rest.
  const changes = {
    ...(name.trim() !== plan.name && { name: name.trim() }),
    ...(description.trim() !== (plan.description ?? '') && { description: description.trim() }),
    ...(isPublic !== plan.publicVisibility && { publicVisibility: isPublic }),
  };
  return { name, setName, description, setDescription, isPublic, setIsPublic, changes };
}

/** The button of the three boxes, and the save behind it. */
function SavePlan(props: Props & { changes: object; hasName: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    const r = await apiRequest<CompensationPlan>(
      props.apiUrl,
      `/api/v1/compensation-plans/${props.plan.id}`,
      { method: 'PATCH', body: props.changes },
    );
    setSaving(false);
    if (!r.ok) {
      setError(failureMessage(r, t, t('organizer.compensationSettings.savePlanError')));
      return;
    }
    props.onSaved(r.data);
    toast.success(t('organizer.compensationSettings.planSaved'));
  }

  const isSame = Object.keys(props.changes).length === 0;
  return (
    <>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || isSame || !props.hasName}
        className="self-start rounded bg-accent px-3 py-1.5 text-xs text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
      >
        {saving
          ? t('organizer.compensationSettings.saving')
          : t('organizer.compensationSettings.savePlan')}
      </button>
    </>
  );
}

interface Props {
  apiUrl: string;
  plan: CompensationPlan;
  onSaved: (plan: CompensationPlan) => void;
}

/**
 * What a pay plan is called, what it is for, and whether everybody may read it: the three things typed when
 * it is made, and never editable after (ruling 1879: Edit opens every parameter).
 */
export function PlanIdentity(props: Props) {
  const { t } = useI18n();
  const { name, setName, description, setDescription, isPublic, setIsPublic, changes } =
    usePlanBoxes(props.plan);
  return (
    <div className="mb-5 flex flex-col gap-3">
      <TextBox
        label={t('organizer.compensationSettings.planName')}
        value={name}
        maxLength={100}
        onChange={setName}
      />
      <TextBox
        label={t('organizer.compensationSettings.planDescription')}
        value={description}
        maxLength={500}
        onChange={setDescription}
      />
      <label className="flex items-center gap-2 text-sm text-foreground-secondary">
        <input
          type="checkbox"
          checked={isPublic}
          onChange={(e) => setIsPublic(e.target.checked)}
          className="accent-accent"
        />
        {t('organizer.compensationSettings.publicVisibility')}
      </label>
      <SavePlan {...props} changes={changes} hasName={name.trim() !== ''} />
    </div>
  );
}
