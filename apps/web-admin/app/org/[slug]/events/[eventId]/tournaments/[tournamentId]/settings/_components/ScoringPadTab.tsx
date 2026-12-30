'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { statusLabel } from '@myclash/ui';
import { TOURNAMENT_SIDE_COLORS } from '@myclash/types';
import {
  buttonsValid,
  DISPLAY_FORM,
  protestLimitValid,
  type DisplayState,
} from '../../../_shared/display-form';
import { DisplayPreview } from '../../../_shared/DisplayPreview';
import { ProtestLimitFields } from '../../../_shared/ProtestLimitFields';
import { RulesFormState } from '../../../_shared/RulesFormState';
import { ReadFailed } from '@/components/ReadFailed';
import type { RulesForm } from '../../../_shared/useEffectiveRules';
import { usePenaltyEntries } from '../../../_shared/usePenaltyEntries';
import { ScoringButtonsField } from './ScoringButtonsField';
import { useTabRules } from './useTabRules';
import type { TabProps } from './tab-props';

/** Opens the Match rules tab, where the afterblow mode is set: the page asks first (O15). */
type OpenMatchRules = { onOpenMatchRules: () => void };

/**
 * What the referee's pad shows: side colours, scoring buttons, pinned penalties and the protest
 * limit in force (`effectiveRules.scoring`), a live sample beside them, and a Save of only what the
 * organiser changed (operator rulings 43, 46).
 */
export function ScoringPadTab({
  tournamentId,
  readOnly,
  readOnlyWhy,
  onOpenMatchRules,
  ...props
}: TabProps & OpenMatchRules) {
  const { t } = useI18n();
  const rules = useTabRules(tournamentId, DISPLAY_FORM, props);
  const { form: data, saving } = rules;
  return (
    <div className="space-y-6">
      <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
        {t('organizer.tournaments.settings.tabs.scoringPad')}
      </h2>
      {data ? (
        <>
          <div className="space-y-6 xl:grid xl:grid-cols-[minmax(0,1fr)_240px] xl:gap-6 xl:space-y-0">
            <PadFields
              tournamentId={tournamentId}
              rules={rules}
              data={data}
              onOpenMatchRules={onOpenMatchRules}
            />
            <PadSample data={data} logoUrl={rules.row?.['logo_url']} />
          </div>
          <button
            type="button"
            onClick={() => {
              // A protest limit or a button the API would refuse blocks the Save: the field says why.
              if (protestLimitValid(data.protestLimit) && buttonsValid(data.buttons))
                void rules.saveTab();
            }}
            disabled={saving || readOnly}
            title={readOnlyWhy}
            className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
          >
            {saving ? t('common.saving') : t('organizer.tournaments.settings.save')}
          </button>
          {rules.auditDialog}
        </>
      ) : (
        <RulesFormState status={rules.status} onRetry={rules.reload} />
      )}
    </div>
  );
}

/** The live sample: beside the fields on a wide screen, under them on a narrow one. */
function PadSample({ data, logoUrl }: { data: DisplayState; logoUrl: unknown }) {
  return (
    <div className="xl:sticky xl:top-6 xl:self-start">
      <DisplayPreview data={data} logoUrl={typeof logoUrl === 'string' ? logoUrl : null} />
    </div>
  );
}

/** The fields, and the setter every one of them changes the form through. */
interface PadPart {
  data: DisplayState;
  set: (change: Partial<DisplayState>) => void;
}

function PadFields({
  tournamentId,
  rules,
  data,
  onOpenMatchRules,
}: { tournamentId: string; rules: RulesForm<DisplayState>; data: DisplayState } & OpenMatchRules) {
  // Effective penalty ruleset entries → the quick-pick pin picker and the protest offer below.
  const penalties = usePenaltyEntries(tournamentId);
  const part: PadPart = { data, set: (change) => rules.setForm({ ...data, ...change }) };
  // The RULESET's own answer, not a guess from its code: a club ruleset may have afterblow.
  const hasAfterblow = Boolean(
    (rules.row?.['ruleset_grammar'] as { hasAfterblow?: boolean } | undefined)?.hasAfterblow,
  );
  return (
    <div className="space-y-6">
      <SideColors {...part} />
      <CleanButtons {...part} />
      {hasAfterblow && rules.rules && (
        <AfterblowButtons
          {...part}
          mode={rules.rules.scoring.afterblowMode}
          onOpenMatchRules={onOpenMatchRules}
        />
      )}
      <QuickPenalties {...part} penalties={penalties} />
      {/* The protest limit, and the penalty of the same list the pad offers past it. */}
      <ProtestLimitFields
        data={data}
        setData={rules.setForm}
        penaltyEntries={penalties.entries}
        penaltyListRead={penalties.read}
      />
    </div>
  );
}

function SideColors({ data, set }: PadPart) {
  const { t } = useI18n();
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium text-foreground-secondary">
        {t('organizer.tournaments.settings.sideColors')}
      </legend>
      <p className="text-xs text-muted">{t('organizer.tournaments.settings.sideColorsHelp')}</p>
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
              onChange={(e) => set({ sideColors: { ...data.sideColors, [side]: e.target.value } })}
              className="w-full rounded-md border border-border px-3 py-2 text-sm"
            >
              {/* Derived, not retyped: a literal list here once reached 8 of the 11 tokens the API
                  accepts. */}
              {TOURNAMENT_SIDE_COLORS.map((c) => (
                <option key={c} value={c}>
                  {statusLabel('color', c, t)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function CleanButtons({ data, set }: PadPart) {
  const { t } = useI18n();
  return (
    <ScoringButtonsField
      legend={t('organizer.tournaments.settings.cleanButtons')}
      note={
        <p className="text-xs text-muted">{t('organizer.tournaments.settings.cleanButtonsHelp')}</p>
      }
      buttons={data.buttons.clean}
      onChange={(clean) => set({ buttons: { ...data.buttons, clean } })}
      names={[{ key: 'label', header: t('organizer.tournaments.settings.buttonNameHeader') }]}
      points={[{ key: 'value', header: t('organizer.tournaments.settings.buttonValueHeader') }]}
      blank={{ label: '', value: 1, visible: true }}
      addLabel={t('admin.orgTournaments.addCleanButton')}
    />
  );
}

/**
 * The afterblow buttons. What an afterblow is worth is also the afterblow mode, a match rule: the
 * line above the buttons says the mode in force and opens the tab that sets it (B7).
 */
function AfterblowButtons({
  data,
  set,
  mode,
  onOpenMatchRules,
}: PadPart & { mode: 'full' | 'deductive' } & OpenMatchRules) {
  const { t } = useI18n();
  return (
    <ScoringButtonsField
      legend={t('organizer.tournaments.settings.afterblowButtons')}
      note={
        <p className="text-xs text-muted">
          {mode === 'deductive'
            ? t('organizer.tournaments.settings.afterblowModeNoteDeductive')
            : t('organizer.tournaments.settings.afterblowModeNoteFull')}{' '}
          <button
            type="button"
            onClick={onOpenMatchRules}
            className="font-medium text-accent underline"
          >
            {t('organizer.tournaments.settings.afterblowModeChange')}
          </button>
        </p>
      }
      buttons={data.buttons.afterblow}
      onChange={(afterblow) => set({ buttons: { ...data.buttons, afterblow } })}
      names={[
        { key: 'label', header: t('organizer.tournaments.settings.buttonNameHeader') },
        {
          key: 'defenderLabel',
          header: t('organizer.tournaments.settings.afterblowNameHeader'),
        },
      ]}
      points={[
        {
          key: 'attackerPts',
          header: t('organizer.tournaments.settings.afterblowAttackerHeader'),
        },
        {
          key: 'defenderPts',
          header: t('organizer.tournaments.settings.afterblowDefenderHeader'),
        },
      ]}
      blank={{ label: '', defenderLabel: '', attackerPts: 1, defenderPts: 1, visible: true }}
      addLabel={t('admin.orgTournaments.addAfterblowButton')}
    />
  );
}

function QuickPenalties({
  data,
  set,
  penalties,
}: PadPart & { penalties: ReturnType<typeof usePenaltyEntries> }) {
  const { t } = useI18n();
  const { entries } = penalties;
  const pinned = data.quickPenalties;
  const toggle = (ref: string) =>
    set({
      quickPenalties: pinned.includes(ref) ? pinned.filter((r) => r !== ref) : [...pinned, ref],
    });
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium text-foreground-secondary">
        {t('organizer.tournaments.settings.quickPenalties')}
      </legend>
      <p className="text-[11px] text-muted">
        {t('organizer.tournaments.settings.quickPenaltiesHelp')}
      </p>
      {penalties.error ? (
        <ReadFailed message={penalties.error} onRetry={penalties.retry} />
      ) : entries.length === 0 ? (
        <p className="text-[11px] text-muted">
          {penalties.read
            ? t('organizer.tournaments.settings.quickPenaltiesEmpty')
            : t('common.loading')}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {entries.map((e) => (
            <label
              key={e.id}
              className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-background"
            >
              <input
                type="checkbox"
                checked={pinned.includes(e.ref_number)}
                onChange={() => toggle(e.ref_number)}
              />
              <span className="font-mono text-xs text-muted">{e.ref_number}</span>
              <span className="flex-1 truncate">{e.short_name}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
