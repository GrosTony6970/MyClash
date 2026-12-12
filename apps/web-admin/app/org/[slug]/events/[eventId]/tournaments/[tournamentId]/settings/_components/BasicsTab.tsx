'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { withPinnedVersion } from '@/lib/selectable-rulesets';
import { useToast } from '@myclash/ui';
import { useOrganizerSelectedEvent } from '@/components/organizer-event-context';
import { type EntrantKind } from '../../../_shared/entrant-kind';
import { TournamentFields } from '../../../_shared/TournamentFields';
import { TournamentLogoField } from '../../../_shared/TournamentLogoField';
import { RepinRulesetDialog } from './RepinRulesetDialog';
import { storedRulesOf, useRepinDialog, type RulesetPair } from './useRepinDialog';
import { apiRequest, failureMessage, isArchivedEventRefusal } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { kindRefusal } from '@/lib/named-refusal';
import { needsAuditOf, rulesChangeRefusal } from '@/lib/rules-change-refusal';
import { PenaltyPickField } from '../../../_shared/PenaltyPickField';
import { TournamentForfeitRules } from '../../../_shared/TournamentForfeitRules';
import { useForfeitRules, type StoredForfeit } from '../../../_shared/useForfeitRules';
import { sameForm, useSavedSnapshot } from '../../../_shared/useSavedSnapshot';
import type { TabProps } from './tab-props';
import { forfeitSavedAfter, saveBody, savedAfter, type TournamentBasics } from './basics-save';
import { basicsOf, loadBasics, type PenaltyRuleset, type Ruleset } from './basics-load';
import { RulesChangeDialog } from './RulesChangeDialog';
import { useRulesChangeDialog, type RulesHost } from './useRulesChangeDialog';

/** What a refused Save sent: the form, and the forfeit rules it would leave stored. */
interface BasicsSent {
  form: TournamentBasics;
  after: StoredForfeit;
}

const apiUrl = getPublicApiUrl();

export function BasicsTab({
  tournamentId,
  readOnly,
  readOnlyWhy,
  onDirtyChange,
  onRulesSaved,
  onNameSaved,
}: TabProps & {
  /** The name the server took: the page's header shows it. */
  onNameSaved?: (name: string) => void;
}) {
  const { t } = useI18n();

  const params = useParams<{ slug: string; eventId: string }>();
  const orgSlug = params.slug;
  const eventId = params.eventId;
  const toast = useToast();
  const { refetchEvents } = useOrganizerSelectedEvent();
  const [data, setData] = useState<TournamentBasics | null>(null);
  // The logo as read: it saves at once (`TournamentLogoField`), never through this tab's Save.
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  // Registrations plus teams, as read: above zero the kind is fixed (`entrant_kind_is_settled`).
  const [entrantCount, setEntrantCount] = useState(0);
  // The kind as last read or saved: a Save sends the kind only when the form changed it.
  const [storedKind, setStoredKind] = useState<EntrantKind>('individual');
  // Save and the ruleset change each mark the fields they sent: a picked ruleset not applied
  // yet is unsaved too.
  const markSaved = useSavedSnapshot(data, onDirtyChange);
  const [rulesets, setRulesets] = useState<Ruleset[]>([]);
  const [penaltyRulesets, setPenaltyRulesets] = useState<PenaltyRuleset[]>([]);
  const [saving, setSaving] = useState(false);
  // The ruleset as currently pinned (captured on load). The dropdown mutates
  // `data.ruleset*`; comparing against this detects a pending ruleset change,
  // which is applied through a dedicated flow (never the plain Save) so it can
  // fall back to the audited re-pin ceremony when results already exist.
  const [originalRuleset, setOriginalRuleset] = useState<RulesetPair | null>(null);
  // Set from the Tournament's own read and from each Save, never from the None read: its rules
  // have no changes, and the Tournament's stay stored.
  const [stored, setStored] = useState<StoredForfeit | null>(null);
  const forfeitRead = useForfeitRules(eventId, tournamentId, data?.penaltyRulesetId ?? '', stored);
  // The new pair is pinned, and the picker's choice is saved.
  const rulesetApplied = (to: RulesetPair) => {
    setOriginalRuleset(to);
    markSaved((saved) =>
      saved ? { ...saved, rulesetCode: to.code, rulesetVersion: to.version } : saved,
    );
  };
  const repin = useRepinDialog({
    tournamentId,
    // A coded refusal is worded by the hook. The owner bar's 403 carries no rules code: the
    // screen's own sentence names the tier the operator would need. Every other refusal carries
    // the API's reason (the hook's fallback).
    otherRefusal: (r) =>
      r.kind === 'unauthenticated' && r.status === 403 && !isArchivedEventRefusal(r)
        ? t('admin.orgTournaments.repinRulesetOwnerOnly')
        : null,
    onRepinned: (to) => {
      rulesetApplied(to);
      onRulesSaved?.();
      toast.success(t('admin.orgTournaments.repinRulesetSuccess'));
    },
  });
  const rememberRules = repin.remember;
  const audit = useRulesChangeDialog<BasicsSent>(tournamentId);

  useEffect(() => {
    if (!orgSlug) return;
    void loadBasics(orgSlug, tournamentId, eventId).then(({ row, rulesets, penaltyRulesets }) => {
      if (row) {
        const { form, forfeit, entrantCount: entrants } = basicsOf(row);
        setData(form);
        setLogoUrl((row['logo_url'] as string | null) ?? null);
        setEntrantCount(entrants);
        setStoredKind(form.entrantKind);
        markSaved(form);
        setStored({ pin: form.penaltyRulesetId, forfeit });
        setOriginalRuleset({ code: form.rulesetCode, version: form.rulesetVersion });
        rememberRules(storedRulesOf(row));
      }
      setRulesets(rulesets);
      setPenaltyRulesets(penaltyRulesets);
    });
  }, [tournamentId, orgSlug, eventId, markSaved, rememberRules]);

  /**
   * The audited save's host (`useRulesChangeDialog`): it sent the forfeit rules alone, so only
   * they are marked saved (ruling 151); the row it read back, or a later read of it, becomes what
   * the next audit and re-pin send back, unless a later save or read was remembered since.
   */
  const auditHost = (): RulesHost<BasicsSent> => ({
    stored: repin.stored!,
    saved: (row, { form: sent, after }) => {
      markSaved((saved) => forfeitSavedAfter(saved, after.forfeit));
      setData((now) =>
        now && sameForm(now.forfeitRules, sent.forfeitRules)
          ? { ...now, forfeitRules: after.forfeit }
          : now,
      );
      setStored((before) => ({ pin: before?.pin ?? null, forfeit: after.forfeit }));
      if (row) rememberRules(storedRulesOf(row));
    },
    stamp: repin.stamp,
    reread: (row, at) => {
      if (repin.stamp() === at) rememberRules(storedRulesOf(row));
    },
    onRulesSaved,
  });

  async function save() {
    if (!data) return;
    setSaving(true);
    try {
      const sent = data;
      const { body, stored: after } = saveBody(sent, stored, storedKind);
      const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
        method: 'PATCH',
        body,
      });
      if (!r.ok) {
        const locked = needsAuditOf(r);
        if (locked) audit.open({ ...locked, body, sent: { form: sent, after } });
        else {
          // A switch to team under a live League link (ruling 981), a change of kind once the
          // Tournament has Pools or a bracket (ruling 1101) and a kind settled by an entrant: said.
          const message =
            kindRefusal(r, t) ??
            rulesChangeRefusal(r, t) ??
            failureMessage(r, t, t('admin.common.saveFailed'));
          if (message) toast.error(message);
        }
        return;
      }
      // The menu's Teams entry follows the Event's kinds of Tournament: a change of kind reads the
      // list again. The context keeps the newest answer, so an older read cannot undo it.
      if (sent.entrantKind !== storedKind) {
        setStoredKind(sent.entrantKind);
        void refetchEvents();
      }
      // The written row (the PATCH answers it): its name and card pin are what a re-pin then
      // confirms and sends back.
      rememberRules(storedRulesOf(r.data as Record<string, unknown>));
      // The form and its snapshot take the changes as now stored, a Reset sent gone: an edit made
      // while the Save was out stays in the form, unsaved.
      markSaved((saved) => savedAfter(saved, sent, after.forfeit));
      setData((now) =>
        now && sameForm(now.forfeitRules, sent.forfeitRules)
          ? { ...now, forfeitRules: after.forfeit }
          : now,
      );
      setStored(after);
      onNameSaved?.(sent.name);
      onRulesSaved?.();
      toast.success(t('organizer.tournaments.settings.saved'));
    } finally {
      setSaving(false);
    }
  }

  const rulesetChoices = originalRuleset
    ? withPinnedVersion(rulesets, originalRuleset, (code, version) =>
        t('organizer.tournaments.settings.rulesetEarlierEndRules', { code, version }),
      )
    : rulesets;
  const rulesetLabel = (code: string, version: string): string =>
    rulesetChoices.find((r) => r.code === code && r.version === version)?.label ?? code;

  /**
   * Apply the pending ruleset change. Tries the ordinary PATCH first (the fast path for a
   * Tournament that has not started); the lock's coded refusal (`rules_change_needs_audit`, its
   * list empty: the pair moves only through the re-pin) opens the audited re-pin instead. Every
   * other refusal is said (an archived Event's too, ruling 234).
   */
  async function changeRuleset() {
    if (!data) return;
    const to = { code: data.rulesetCode, version: data.rulesetVersion };
    const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
      method: 'PATCH',
      body: { rulesetCode: to.code, rulesetVersion: to.version },
    });
    if (r.ok) {
      rememberRules(storedRulesOf(r.data as Record<string, unknown>));
      rulesetApplied(to);
      onRulesSaved?.();
      toast.success(t('admin.orgTournaments.changeRulesetSuccess'));
      return;
    }
    if (needsAuditOf(r)) {
      await repin.open(to);
      return;
    }
    const message = rulesChangeRefusal(r, t) ?? failureMessage(r, t, t('admin.common.saveFailed'));
    if (message) toast.error(message);
  }

  if (!data) return <p className="text-sm text-muted">{t('common.loading')}</p>;

  const rulesetChanged =
    originalRuleset != null &&
    (data.rulesetCode !== originalRuleset.code || data.rulesetVersion !== originalRuleset.version);

  return (
    <div className="space-y-4">
      <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
        {t('organizer.tournaments.settings.tabs.tournament')}
      </h2>

      <TournamentFields
        value={data}
        onChange={(fields) => setData({ ...data, ...fields })}
        kindFixed={entrantCount > 0}
        slugLocked
        disabled={readOnly}
      />
      <TournamentLogoField tournamentId={tournamentId} storedUrl={logoUrl} disabled={readOnly} />

      <Field label={t('organizer.tournaments.settings.ruleset')}>
        <select
          value={`${data.rulesetCode}:${data.rulesetVersion}`}
          onChange={(e) => {
            const [code, version] = e.target.value.split(':');
            setData({ ...data, rulesetCode: code!, rulesetVersion: version! });
          }}
          className="w-full rounded-md border border-border px-3 py-2 text-sm"
        >
          {rulesetChoices.map((r) => (
            <option key={`${r.code}:${r.version}`} value={`${r.code}:${r.version}`}>
              {r.label}
            </option>
          ))}
        </select>
        {rulesetChanged && (
          <button
            type="button"
            onClick={() => void changeRuleset()}
            disabled={readOnly}
            className="mt-2 rounded-md border border-accent px-3 py-1.5 text-sm font-semibold text-accent hover:bg-accent/10"
          >
            {t('admin.orgTournaments.changeRuleset')}
          </button>
        )}
      </Field>

      <PenaltyPickField
        value={data.penaltyRulesetId ?? ''}
        options={penaltyRulesets}
        onChange={(id) => setData({ ...data, penaltyRulesetId: id || null })}
      />
      {/* A team Tournament takes no forfeit rules (ruling 972): hidden, and not sent. */}
      {data.entrantKind === 'individual' && (
        <TournamentForfeitRules
          shown={forfeitRead}
          saved={stored?.forfeit ?? null}
          value={data.forfeitRules}
          onChange={(forfeitRules) => setData({ ...data, forfeitRules })}
          disabled={readOnly}
        />
      )}

      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || readOnly}
        title={readOnlyWhy}
        className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
      >
        {saving ? t('common.saving') : t('organizer.tournaments.settings.save')}
      </button>

      {originalRuleset && repin.stored && repin.target && (
        <RepinRulesetDialog
          fromLabel={rulesetLabel(originalRuleset.code, originalRuleset.version)}
          toLabel={rulesetLabel(repin.target.code, repin.target.version)}
          tournamentName={repin.stored.name}
          preview={repin.preview}
          previewError={repin.previewError}
          busy={repin.busy}
          error={repin.error}
          onConfirm={(words) => void repin.confirm(words)}
          onClose={repin.close}
        />
      )}
      {repin.stored && (
        <RulesChangeDialog dialog={audit} tournamentName={repin.stored.name} host={auditHost} />
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-foreground-secondary mb-1">{label}</span>
      {children}
    </label>
  );
}
