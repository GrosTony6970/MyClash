'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { FormField, Switch, useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import type { SeatWeapons } from '@myclash/types/seat-weapons';
import {
  holdsRatingRule,
  TEAM_RULE_KINDS,
  teamRuleNumbersOf,
  teamRulesOf,
  type TeamRuleKind,
} from '@myclash/types/team-rules';
import { getPublicApiUrl } from '@/lib/api-url';
import type { TeamDuels } from '@/lib/duel-seats';
import { teamTournamentOf, type TeamTournament } from '../../../../teams/team-form';
import { RulesFormState } from '../../../_shared/RulesFormState';
import type { RulesStatus } from '../../../_shared/useEffectiveRules';
import { sameForm, useDirtyReport } from '../../../_shared/useSavedSnapshot';
import { WeaponBlocks } from './WeaponBlocks';
import {
  armouryFormOf,
  armouryIssueOf,
  armouryServerRefusal,
  type ArmouryForm,
} from './armoury-form';
import {
  saveBodyOf,
  seatsReadOf,
  type SeatIssue,
  type SeatsRead,
  type TabValues,
} from './seat-weapons-form';
import type { TabProps } from './tab-props';
import {
  capCountWords,
  FIELD_LABEL,
  formOf,
  issuesOf,
  RULE_TITLE,
  rulesOf,
  seatWeaponUnknownOf,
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

/** The tab's read of the Tournament: its rules as a form, its labels, and what the cap's line reads. */
interface TeamRulesRead {
  status: RulesStatus;
  form: TeamRulesForm | null;
  setForm: Dispatch<SetStateAction<TeamRulesForm | null>>;
  /** The stored list cannot be read (Call 10): the banner, until a save sends rules. */
  unreadable: boolean;
  teamDuels: TeamDuels | null;
  /** The "Weapon per seat" block's part (slice 7c). */
  seats: SeatsRead;
  /** The "Armoury" block's rows as typed (null while off), and their setter. */
  armoury: { rows: ArmouryForm; set: (rows: ArmouryForm) => void };
  /** The tab's values as last read or saved: the dirty guard and the Save compare with it. */
  stored: TabValues | null;
  /** A save took `sent`; the banner goes: unreadable rules are always sent (`saveBodyOf`). */
  saved: (sent: TabValues) => void;
  retry: () => void;
}

/** The tab's values from the Tournament as read: its rules, its labels and its Armoury. */
function readValuesOf(row: Record<string, unknown>) {
  const rules = teamRulesOf(row['team_rules']);
  const read = teamTournamentOf(row);
  const armoury = armouryFormOf(read?.armoury ?? null);
  const values: TabValues = { form: formOf(rules), seats: read?.seatWeapons ?? [], armoury };
  return { read, values, unreadable: rules === null };
}

function useTeamRulesRead(
  tournamentId: string,
  onDirtyChange?: (dirty: boolean) => void,
): TeamRulesRead {
  const [status, setStatus] = useState<RulesStatus>('loading');
  const [form, setForm] = useState<TeamRulesForm | null>(null);
  const [seatList, setSeatList] = useState<SeatWeapons>([]);
  const [armouryRows, setArmouryRows] = useState<ArmouryForm>(null);
  const [stored, setStored] = useState<TabValues | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [tournament, setTournament] = useState<TeamTournament | null>(null);
  const now = form && { form, seats: seatList, armoury: armouryRows };
  useDirtyReport(now !== null && stored !== null && !sameForm(now, stored), onDirtyChange);
  // Each Retry reads again.
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let current = true;
    const path = `/api/v1/tournaments/${tournamentId}`;
    void apiRequest<Record<string, unknown>>(apiUrl, path).then((r) => {
      if (!current) return;
      if (!r.ok) return setStatus('failed');
      const { read, values, unreadable: lost } = readValuesOf(r.data);
      setForm(values.form);
      setSeatList(values.seats);
      setArmouryRows(values.armoury);
      setStored(values);
      setUnreadable(lost);
      setTournament(read);
      setStatus('ready');
    });
    return () => {
      current = false;
    };
  }, [tournamentId, reads]);
  const saved = (sent: TabValues) => {
    setStored(sent);
    setUnreadable(false);
  };
  const retry = () => {
    setStatus('loading');
    setReads((n) => n + 1);
  };
  const seats = seatsReadOf(seatList, setSeatList, stored, tournament);
  const teamDuels = tournament?.teamDuels ?? null;
  const armoury = { rows: armouryRows, set: setArmouryRows };
  return { status, form, setForm, unreadable, teamDuels, seats, armoury, stored, saved, retry };
}

/**
 * The tab's Save: `PATCH tournaments/:id` with what moved (`saveBodyOf`, Call 69); the bounds of
 * the rules sent checked first (Call 40), with an issue nothing is sent; its refusals in the tab's
 * own words (Call 39), a refused label also under its picker. An Armoury sent is checked first
 * too (`armouryIssueOf`), and its refusal is said under its rows. Only a save that sent the rules
 * tells the page (`onRulesSaved`): a label moves no team's verdict (review pass 2).
 */
function useTeamRulesSave(tournamentId: string, read: TeamRulesRead, onRulesSaved?: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const [issues, setIssues] = useState<Map<TeamRuleKind, IssueLine[]>>(new Map());
  const [seatIssue, setSeatIssue] = useState<SeatIssue | null>(null);
  const [armouryIssue, setArmouryIssue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  async function save() {
    if (!read.form || !read.stored) return;
    const sent = { form: read.form, seats: read.seats.list, armoury: read.armoury.rows };
    const body = saveBodyOf(sent, read.stored, read.unreadable);
    // A save that sends no rules checks no bound.
    const found = body.teamRules
      ? issuesOf(body.teamRules, t)
      : new Map<TeamRuleKind, IssueLine[]>();
    const stockIssue = body.armoury ? armouryIssueOf(body.armoury, t) : null;
    setIssues(found);
    setSeatIssue(null);
    setArmouryIssue(stockIssue);
    if (found.size > 0 || stockIssue) return;
    setSaving(true);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
        method: 'PATCH',
        body,
      });
      if (!r.ok) {
        const message =
          teamRulesRefusal(r, t) ?? failureMessage(r, t, t('admin.common.saveFailed'));
        if (message) toast.error(message);
        const unknown = seatWeaponUnknownOf(r);
        if (unknown && message) setSeatIssue({ ...unknown, sentence: message });
        setArmouryIssue(armouryServerRefusal(r, t));
        return;
      }
      read.saved(sent);
      if (body.teamRules) onRulesSaved?.();
      toast.success(t('organizer.tournaments.settings.saved'));
    } finally {
      setSaving(false);
    }
  }
  const clearIssues = () => setIssues(new Map());
  return { save, saving, issues, seatIssue, armouryIssue, clearIssues };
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
      <TeamRulesHeading read={read} />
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
            <WeaponBlocks read={read} issues={saver} />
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

/**
 * The tab's title and intro, the banner of a stored list that cannot be read (Call 10), and, while
 * the stored rules hold a rating rule and the Tournament has no weapon, the way out (slice 7c, Call
 * 73): a save of labels alone is taken, so the tab says what is still wrong.
 */
function TeamRulesHeading({ read }: { read: TeamRulesRead }) {
  const { t } = useI18n();
  const { unreadable, stored } = read;
  const needsWeapon =
    stored !== null && read.seats.weapon === null && holdsRatingRule(rulesOf(stored.form));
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
      {needsWeapon && (
        <p
          role="status"
          className="rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-foreground"
        >
          {t('organizer.teams.rules.refusal.needsWeapon')}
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
