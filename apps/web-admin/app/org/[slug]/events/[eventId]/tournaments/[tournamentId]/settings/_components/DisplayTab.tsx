'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { statusLabel } from '@myclash/ui';
import { TOURNAMENT_SIDE_COLORS } from '@myclash/types';
import { DISPLAY_FORM, protestLimitValid } from '../../../_shared/display-form';
import { ProtestLimitFields } from '../../../_shared/ProtestLimitFields';
import { RulesFormState } from '../../../_shared/RulesFormState';
import { usePenaltyEntries } from '../../../_shared/usePenaltyEntries';
import { useTabRules } from './useTabRules';
import type { TabProps } from './tab-props';

// Derived, not retyped — see Step3Display: the old literal list reached only 8
// of the 11 tokens the API accepts.
const COLORS = TOURNAMENT_SIDE_COLORS;

/**
 * The scoring buttons, side colours and pinned penalties in force (`effectiveRules.scoring`), and
 * a Save of only what the organiser changed (operator rulings 43, 46).
 */
export function DisplayTab({ tournamentId, readOnly, readOnlyWhy, ...props }: TabProps) {
  const { t } = useI18n();

  const rules = useTabRules(tournamentId, DISPLAY_FORM, props);
  const { form: data, setForm: setData, saving } = rules;
  // Effective penalty ruleset entries → the quick-pick pin picker and the protest offer below.
  const { entries: penaltyEntries, read: penaltyListRead } = usePenaltyEntries(tournamentId);

  const heading = (
    <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
      {t('organizer.tournaments.settings.tabs.scoringPad')}
    </h2>
  );
  if (!data) {
    return (
      <div className="space-y-6">
        {heading}
        <RulesFormState status={rules.status} onRetry={rules.reload} />
      </div>
    );
  }

  // The ruleset's own answer — see the fieldset comment below.
  const hasAfterblow = Boolean(
    (rules.row?.['ruleset_grammar'] as { hasAfterblow?: boolean } | undefined)?.hasAfterblow,
  );
  // A protest limit the API would refuse blocks the Save (`ProtestLimitFields` says why).
  const limitInvalid = !protestLimitValid(data.protestLimit);

  const toggleQuick = (ref: string) => {
    const pinned = data.quickPenalties;
    setData({
      ...data,
      quickPenalties: pinned.includes(ref) ? pinned.filter((r) => r !== ref) : [...pinned, ref],
    });
  };

  return (
    <div className="space-y-6">
      {heading}

      <fieldset className="space-y-2">
        <legend className="text-xs font-medium text-foreground-secondary">
          {t('organizer.tournaments.settings.sideColors')}
        </legend>
        <div className="flex gap-3">
          {(['red', 'blue'] as const).map((side) => (
            <label key={side} className="flex-1">
              <span className="block text-[11px] uppercase tracking-wide text-muted mb-1">
                {side === 'red'
                  ? t('organizer.tournaments.settings.sideFighter1')
                  : t('organizer.tournaments.settings.sideFighter2')}
              </span>
              <select
                value={data.sideColors[side]}
                onChange={(e) =>
                  setData({
                    ...data,
                    sideColors: { ...data.sideColors, [side]: e.target.value },
                  })
                }
                className="w-full rounded-md border border-border px-3 py-2 text-sm"
              >
                {COLORS.map((c) => (
                  <option key={c} value={c}>
                    {statusLabel('color', c, t)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-xs font-medium text-foreground-secondary">
          {t('organizer.tournaments.settings.cleanButtons')}
        </legend>
        {data.buttons.clean.length > 0 && (
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted">
            <span className="flex-1" aria-hidden />
            {/* name column is labelled by the legend */}
            <span className="w-20">{t('organizer.tournaments.settings.buttonValueHeader')}</span>
            {/* Invisible spacers mirror the trailing checkbox + Remove so "Value" sits over its field. */}
            <span aria-hidden className="invisible w-4" />
            <span aria-hidden className="invisible w-14" />
          </div>
        )}
        {data.buttons.clean.map((btn, i) => (
          <div key={i} className="flex gap-2 items-center">
            <input
              aria-label={t('organizer.fieldNames.buttonName', { n: i + 1 })}
              value={btn.label}
              onChange={(e) =>
                setData({
                  ...data,
                  buttons: {
                    ...data.buttons,
                    clean: data.buttons.clean.map((b, j) =>
                      j === i ? { ...b, label: e.target.value } : b,
                    ),
                  },
                })
              }
              className="flex-1 rounded-md border border-border px-3 py-2 text-sm"
              placeholder={t('admin.orgTournaments.buttonLabelPlaceholder')}
            />
            <input
              type="number"
              value={btn.value}
              onChange={(e) =>
                setData({
                  ...data,
                  buttons: {
                    ...data.buttons,
                    clean: data.buttons.clean.map((b, j) =>
                      j === i ? { ...b, value: Number(e.target.value) } : b,
                    ),
                  },
                })
              }
              className="w-20 rounded-md border border-border px-3 py-2 text-sm"
            />
            <input
              type="checkbox"
              checked={btn.visible}
              onChange={(e) =>
                setData({
                  ...data,
                  buttons: {
                    ...data.buttons,
                    clean: data.buttons.clean.map((b, j) =>
                      j === i ? { ...b, visible: e.target.checked } : b,
                    ),
                  },
                })
              }
            />
            <button
              type="button"
              onClick={() =>
                setData({
                  ...data,
                  buttons: { ...data.buttons, clean: data.buttons.clean.filter((_, j) => j !== i) },
                })
              }
              className="text-xs text-danger hover:underline"
            >
              {t('admin.orgTournaments.remove')}
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            setData({
              ...data,
              buttons: {
                ...data.buttons,
                clean: [...data.buttons.clean, { label: '', value: 1, visible: true }],
              },
            })
          }
          className="text-xs text-foreground-secondary hover:underline"
        >
          {t('admin.orgTournaments.addCleanButton')}
        </button>
      </fieldset>

      {/* Driven by the ruleset, not by its name — see Step3Display. */}
      {hasAfterblow && (
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-foreground-secondary">
            {t('organizer.tournaments.settings.afterblowButtons')}
          </legend>
          {data.buttons.afterblow.length > 0 && (
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted">
              <span className="flex-1" aria-hidden />
              {/* name column is labelled by the legend */}
              <span className="w-16">
                {t('organizer.tournaments.settings.afterblowAttackerHeader')}
              </span>
              <span className="w-16">
                {t('organizer.tournaments.settings.afterblowDefenderHeader')}
              </span>
              {/* Invisible spacers mirror the trailing checkbox + Remove so the headers stay over their fields. */}
              <span aria-hidden className="invisible w-4" />
              <span aria-hidden className="invisible w-14" />
            </div>
          )}
          {data.buttons.afterblow.map((btn, i) => (
            <div key={i} className="flex gap-2 items-center">
              <input
                aria-label={t('organizer.fieldNames.buttonName', { n: i + 1 })}
                value={btn.label}
                onChange={(e) =>
                  setData({
                    ...data,
                    buttons: {
                      ...data.buttons,
                      afterblow: data.buttons.afterblow.map((b, j) =>
                        j === i ? { ...b, label: e.target.value } : b,
                      ),
                    },
                  })
                }
                className="flex-1 rounded-md border border-border px-3 py-2 text-sm"
                placeholder={t('admin.orgTournaments.buttonLabelPlaceholder')}
              />
              <input
                type="number"
                value={btn.attackerPts}
                onChange={(e) =>
                  setData({
                    ...data,
                    buttons: {
                      ...data.buttons,
                      afterblow: data.buttons.afterblow.map((b, j) =>
                        j === i ? { ...b, attackerPts: Number(e.target.value) } : b,
                      ),
                    },
                  })
                }
                className="w-16 rounded-md border border-border px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={btn.defenderPts}
                onChange={(e) =>
                  setData({
                    ...data,
                    buttons: {
                      ...data.buttons,
                      afterblow: data.buttons.afterblow.map((b, j) =>
                        j === i ? { ...b, defenderPts: Number(e.target.value) } : b,
                      ),
                    },
                  })
                }
                className="w-16 rounded-md border border-border px-3 py-2 text-sm"
              />
              <input
                type="checkbox"
                checked={btn.visible}
                onChange={(e) =>
                  setData({
                    ...data,
                    buttons: {
                      ...data.buttons,
                      afterblow: data.buttons.afterblow.map((b, j) =>
                        j === i ? { ...b, visible: e.target.checked } : b,
                      ),
                    },
                  })
                }
              />
              <button
                type="button"
                onClick={() =>
                  setData({
                    ...data,
                    buttons: {
                      ...data.buttons,
                      afterblow: data.buttons.afterblow.filter((_, j) => j !== i),
                    },
                  })
                }
                className="text-xs text-danger hover:underline"
              >
                {t('admin.orgTournaments.remove')}
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setData({
                ...data,
                buttons: {
                  ...data.buttons,
                  afterblow: [
                    ...data.buttons.afterblow,
                    { label: '', attackerPts: 1, defenderPts: 1, visible: true },
                  ],
                },
              })
            }
            className="text-xs text-foreground-secondary hover:underline"
          >
            {t('admin.orgTournaments.addAfterblowButton')}
          </button>
        </fieldset>
      )}

      <fieldset className="space-y-2">
        <legend className="text-xs font-medium text-foreground-secondary">
          {t('organizer.tournaments.settings.quickPenalties')}
        </legend>
        <p className="text-[11px] text-muted">
          {t('organizer.tournaments.settings.quickPenaltiesHelp')}
        </p>
        {penaltyEntries.length === 0 ? (
          <p className="text-[11px] text-muted">
            {t('organizer.tournaments.settings.quickPenaltiesEmpty')}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {penaltyEntries.map((e) => (
              <label
                key={e.id}
                className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-background"
              >
                <input
                  type="checkbox"
                  checked={data.quickPenalties.includes(e.ref_number)}
                  onChange={() => toggleQuick(e.ref_number)}
                />
                <span className="font-mono text-xs text-muted">{e.ref_number}</span>
                <span className="flex-1 truncate">{e.short_name}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      {/* The protest limit, and the penalty of the same list the pad offers past it. */}
      <ProtestLimitFields
        data={data}
        setData={setData}
        penaltyEntries={penaltyEntries}
        penaltyListRead={penaltyListRead}
      />

      <button
        type="button"
        onClick={() => {
          if (!limitInvalid) void rules.saveTab();
        }}
        disabled={saving || readOnly}
        title={readOnlyWhy}
        className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
      >
        {saving ? t('common.saving') : t('organizer.tournaments.settings.save')}
      </button>
      {rules.auditDialog}
    </div>
  );
}
