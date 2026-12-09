'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { FormField, Switch, useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import {
  TEAM_RULE_KINDS,
  teamRuleNumbersOf,
  teamRulesOf,
  type TeamRuleKind,
} from '@myclash/types/team-rules';
import { getPublicApiUrl } from '@/lib/api-url';
import type { TeamDuels } from '@/lib/duel-seats';
import { teamTournamentOf } from '../../../../teams/team-form';
import { RulesFormState } from '../../../_shared/RulesFormState';
import type { RulesStatus } from '../../../_shared/useEffectiveRules';
import { useSavedSnapshot } from '../../../_shared/useSavedSnapshot';
import type { TabProps } from './tab-props';
import {
  capCountWords,
  FIELD_LABEL,
  formOf,
  issuesOf,
  RULE_TITLE,
  rulesOf,
  teamRulesRefusal,
  type IssueLine,
  type RuleBlock,
  type TeamRulesForm,
} from './team-rules-form';

const apiUrl = getPublicApiUrl();

/** The help line under a kind's numbers (rulings 1315, 1224); the cap's count line is its own. */
const HELP: Partial<Record<TeamRuleKind, string>> = {
  club_same: 'organizer.teams.rules.clubHelp',
  club_mixed: 'organizer.teams.rules.clubHelp',
  women: 'organizer.teams.rules.womenHelp',
};

/** The tab's read of the Tournament: its rules as a form, and what the cap's line reads. */
interface TeamRulesRead {
  status: RulesStatus;
  form: TeamRulesForm | null;
  setForm: Dispatch<SetStateAction<TeamRulesForm | null>>;
  /** The stored list cannot be read (Call 10): the banner, until a save replaces it. */
  unreadable: boolean;
  teamDuels: TeamDuels | null;
  /** A save took `form`: the dirty guard compares against it, and the banner goes. */
  saved: (form: TeamRulesForm) => void;
  retry: () => void;
}

function useTeamRulesRead(
  tournamentId: string,
  onDirtyChange?: (dirty: boolean) => void,
): TeamRulesRead {
  const [status, setStatus] = useState<RulesStatus>('loading');
  const [form, setForm] = useState<TeamRulesForm | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [teamDuels, setTeamDuels] = useState<TeamDuels | null>(null);
  const markSaved = useSavedSnapshot(form, onDirtyChange);
  // Each Retry reads again.
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let current = true;
    const path = `/api/v1/tournaments/${tournamentId}`;
    void apiRequest<Record<string, unknown>>(apiUrl, path).then((r) => {
      if (!current) return;
      if (!r.ok) return setStatus('failed');
      const rules = teamRulesOf(r.data['team_rules']);
      setForm(formOf(rules));
      markSaved(formOf(rules));
      setUnreadable(rules === null);
      setTeamDuels(teamTournamentOf(r.data)?.teamDuels ?? null);
      setStatus('ready');
    });
    return () => {
      current = false;
    };
  }, [tournamentId, reads, markSaved]);
  const saved = (sent: TeamRulesForm) => {
    markSaved(sent);
    setUnreadable(false);
  };
  const retry = () => {
    setStatus('loading');
    setReads((n) => n + 1);
  };
  return { status, form, setForm, unreadable, teamDuels, saved, retry };
}

/**
 * The tab's Save: the bounds checked first (Call 40), with an issue nothing is sent; else
 * `PATCH tournaments/:id { teamRules }` alone, its refusals in the tab's own words (Call 39).
 */
function useTeamRulesSave(tournamentId: string, read: TeamRulesRead, onRulesSaved?: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const [issues, setIssues] = useState<Map<TeamRuleKind, IssueLine[]>>(new Map());
  const [saving, setSaving] = useState(false);
  async function save() {
    const sent = read.form;
    if (!sent) return;
    const rules = rulesOf(sent);
    const found = issuesOf(rules, t);
    setIssues(found);
    if (found.size > 0) return;
    setSaving(true);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
        method: 'PATCH',
        body: { teamRules: rules },
      });
      if (!r.ok) {
        const message =
          teamRulesRefusal(r, t) ?? failureMessage(r, t, t('admin.common.saveFailed'));
        if (message) toast.error(message);
        return;
      }
      read.saved(sent);
      onRulesSaved?.();
      toast.success(t('organizer.tournaments.settings.saved'));
    } finally {
      setSaving(false);
    }
  }
  return { save, saving, issues, clearIssues: () => setIssues(new Map()) };
}

/**
 * The "Team rules" settings tab of a team Tournament (slice 7a T9, Calls 10, 21, 39, 40). Its own
 * Save, its own dirty guard and its own refusal words. No default-size field (Call 39). The teams
 * a save breaks are named by the page (`TeamsNowBreaking`).
 */
export function TeamRulesTab({
  tournamentId,
  readOnly,
  readOnlyWhy,
  onDirtyChange,
  onRulesSaved,
}: TabProps) {
  const { t } = useI18n();
  const read = useTeamRulesRead(tournamentId, onDirtyChange);
  const saver = useTeamRulesSave(tournamentId, read, onRulesSaved);
  const { form } = read;
  const edit = (kind: TeamRuleKind, block: RuleBlock) => {
    read.setForm((now) => (now ? { ...now, [kind]: block } : now));
    saver.clearIssues();
  };
  return (
    <div className="space-y-4">
      <TeamRulesHeading unreadable={read.unreadable} />
      {form ? (
        <>
          <fieldset disabled={readOnly} className="space-y-3">
            {TEAM_RULE_KINDS.map((kind) => (
              <RuleBlockFields
                key={kind}
                kind={kind}
                block={form[kind]}
                onChange={(block) => edit(kind, block)}
                issues={saver.issues.get(kind) ?? []}
                capLine={kind === 'team_rating_total' ? capCountWords(form, read.teamDuels) : null}
              />
            ))}
          </fieldset>
          <button
            type="button"
            onClick={() => void saver.save()}
            disabled={saver.saving || readOnly}
            title={readOnlyWhy}
            className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
          >
            {saver.saving ? t('common.saving') : t('organizer.tournaments.settings.save')}
          </button>
        </>
      ) : (
        <RulesFormState status={read.status} onRetry={read.retry} />
      )}
    </div>
  );
}

/** The tab's title and intro, and the banner of a stored list that cannot be read (Call 10). */
function TeamRulesHeading({ unreadable }: { unreadable: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <div>
        <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
          {t('organizer.tournaments.settings.teamRules')}
        </h2>
        <p className="mt-1 text-sm text-muted">{t('organizer.teams.rules.intro')}</p>
      </div>
      {unreadable && (
        <p
          role="status"
          className="rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-foreground"
        >
          {t('organizer.teams.rules.unreadable')}
        </p>
      )}
    </>
  );
}

/** What is wrong, one sentence each, in the danger tone. */
function IssueSentences({ lines }: { lines: readonly IssueLine[] }) {
  return lines.map(({ sentence }) => (
    <p key={sentence} role="alert" className="text-sm text-danger">
      {sentence}
    </p>
  ));
}

/**
 * One kind: its switch, then its numbers (each with what is wrong with it), its help line, and
 * what is wrong with the rule as a whole.
 */
function RuleBlockFields({
  kind,
  block,
  onChange,
  issues,
  capLine,
}: {
  kind: TeamRuleKind;
  block: RuleBlock;
  onChange: (block: RuleBlock) => void;
  issues: IssueLine[];
  capLine: ReturnType<typeof capCountWords> | null;
}) {
  const { t } = useI18n();
  const title = t(RULE_TITLE[kind]);
  const help = HELP[kind];
  return (
    <div className="space-y-3 rounded-md border border-border p-4" data-rule={kind}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-foreground">{title}</span>
        <Switch
          checked={block.on}
          onChange={(on) => onChange({ ...block, on })}
          ariaLabel={title}
        />
      </div>
      {block.on && (
        <>
          <RuleNumbers
            kind={kind}
            title={title}
            block={block}
            onChange={onChange}
            issues={issues}
          />
          {help && <p className="text-xs text-muted">{t(help)}</p>}
          {capLine && <p className="text-xs text-muted">{t(capLine.key, capLine.values)}</p>}
        </>
      )}
      <IssueSentences lines={issues.filter((line) => line.field === null)} />
    </div>
  );
}

/**
 * A kind's numbers on `FormField` (known-deviations D6), their bounds from the one owner; under
 * each, what is wrong with that number (its `field`).
 */
function RuleNumbers({
  kind,
  title,
  block,
  onChange,
  issues,
}: {
  kind: TeamRuleKind;
  title: string;
  block: RuleBlock;
  onChange: (block: RuleBlock) => void;
  issues: IssueLine[];
}) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {teamRuleNumbersOf(kind).map(({ field, min, max }) => (
        <div key={field} className="space-y-1" data-field={field}>
          <FormField
            label={t(FIELD_LABEL[field])}
            aria-label={`${title}: ${t(FIELD_LABEL[field])}`}
            hint={field === 'unratedAs' ? t('organizer.teams.rules.unratedHelp') : undefined}
            type="number"
            min={min}
            max={max}
            value={block.values[field] ?? ''}
            onChange={(e) =>
              onChange({ ...block, values: { ...block.values, [field]: e.target.value } })
            }
          />
          <IssueSentences lines={issues.filter((line) => line.field === field)} />
        </div>
      ))}
    </div>
  );
}
