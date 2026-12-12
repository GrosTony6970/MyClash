'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useEffect, useState } from 'react';
import { TournamentColorDot, useToast, statusLabel } from '@myclash/ui';
import { useWeaponOptions } from '@/hooks/useWeaponOptions';
import { useOrganizerSelectedEvent } from '@/components/organizer-event-context';
import { TOURNAMENT_COLORS } from '../../_lib/tournament-colors';
import { matchWeapon } from './weapon-match';
import { pickWizardDefaults } from './wizard-defaults';
import { fetchSelectableRulesets, withPinnedVersion } from '@/lib/selectable-rulesets';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { needsAuditOf, rulesChangeRefusal } from '@/lib/rules-change-refusal';
import { RulesChangeElsewhere } from './RulesChangeElsewhere';
import { PenaltyPickField } from '../../_shared/PenaltyPickField';
import { TournamentForfeitRules } from '../../_shared/TournamentForfeitRules';
import { useForfeitForm } from '../../_shared/useForfeitForm';
import { CapacityFields } from '../../_shared/CapacityFields';
import { EntrantKindField } from '../../_shared/EntrantKindField';
import { kindRefusal } from '@/lib/named-refusal';
import { useEntrantKind } from '../../_shared/useEntrantKind';

const apiUrl = getPublicApiUrl();

interface Ruleset {
  code: string;
  version: string;
  label: string;
}
interface PenaltyRuleset {
  id: string;
  name: string;
  /** Platform built-in (the FFAMHE penalty ruleset) — used to pre-select a default. */
  built_in?: boolean;
  code?: string;
}

function slugify(s: string) {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
}

/**
 * The two lists step 1 picks from. The rulesets are Event-scoped, so an
 * org-authored ruleset is selectable at all: the bare /rulesets catalog is
 * registry-only and can never contain one. The penalty rulesets are the
 * organisation's own list, as the Tournament settings tab reads it: the
 * platform-wide one is for platform staff only.
 */
function loadCatalogs(eventId: string, orgId: string) {
  return Promise.all([
    fetchSelectableRulesets(apiUrl, eventId),
    apiRequest<PenaltyRuleset[]>(apiUrl, `/api/v1/organizations/${orgId}/penalty-rulesets`).then(
      (r) => (r.ok ? r.data : []),
    ),
  ]);
}

export function Step1Basics({
  eventId,
  initialTournamentId,
  onCreated,
  readOnly,
}: {
  eventId: string;
  initialTournamentId: string | null;
  onCreated: (id: string) => void;
  /** The Event is archived: the server refuses the step's save, so its button is closed. */
  readOnly: boolean;
}) {
  const { t } = useI18n();

  const toast = useToast();
  const { orgId, refetchEvents } = useOrganizerSelectedEvent();
  const weaponOptions = useWeaponOptions();
  const entrants = useEntrantKind();
  const adoptKind = entrants.adopt;
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [weapon, setWeapon] = useState('');
  const [weaponTouched, setWeaponTouched] = useState(false);
  const [rulesetCode, setRulesetCode] = useState('TF_v1');
  // None until the picker's list names one: a create that sends none gets the
  // built-in's latest version from the server, never an older engine.
  const [rulesetVersion, setRulesetVersion] = useState<string | undefined>(undefined);
  const [penaltyRulesetId, setPenaltyRulesetId] = useState<string>('');
  const [color, setColor] = useState<string>('');
  const [maxParticipants, setMaxParticipants] = useState<string>('');
  const [maxWaitlist, setMaxWaitlist] = useState<string>('');
  const [rulesets, setRulesets] = useState<Ruleset[]>([]);
  const [penaltyRulesets, setPenaltyRulesets] = useState<PenaltyRuleset[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // A resumed draft's change needs the audit: made from the settings (ruling 168).
  const [needsAudit, setNeedsAudit] = useState(false);
  const forfeit = useForfeitForm(eventId, initialTournamentId, penaltyRulesetId);
  const adoptForfeit = forfeit.adopt;

  useEffect(() => {
    if (!orgId) return;
    void loadCatalogs(eventId, orgId).then(([r, p]) => {
      setRulesets(r as Ruleset[]);
      setPenaltyRulesets(p);
      // For a brand-new tournament, pre-select the TF ruleset + FFAMHE penalty.
      // (Resuming an existing draft loads its saved values below instead.)
      if (!initialTournamentId) {
        const d = pickWizardDefaults(r as Ruleset[], p);
        if (d.ruleset) {
          setRulesetCode(d.ruleset.code);
          setRulesetVersion(d.ruleset.version);
        }
        if (d.penaltyId) setPenaltyRulesetId(d.penaltyId);
      }
    });
  }, [initialTournamentId, eventId, orgId]);

  useEffect(() => {
    if (initialTournamentId) {
      // Silent read: an unresumed draft shows the blank form (its forfeit block, the None
      // rules), and the save below reports its own refusal.
      void apiRequest<Record<string, unknown>>(
        apiUrl,
        `/api/v1/tournaments/${initialTournamentId}`,
      ).then((r) => {
        const row = r.ok ? r.data : {};
        adoptForfeit(row);
        if (!r.ok) return;
        setName(row['name'] as string);
        setSlug(row['slug'] as string);
        setWeapon((row['weapon'] as string | null) ?? '');
        setWeaponTouched(true);
        setRulesetCode(row['ruleset_code'] as string);
        setRulesetVersion(row['ruleset_version'] as string);
        setPenaltyRulesetId((row['penalty_ruleset_id'] as string | null) ?? '');
        setColor((row['color'] as string | null) ?? '');
        const maxP = row['max_participants'] as number | null;
        const maxW = row['max_waitlist'] as number | null;
        setMaxParticipants(maxP != null ? String(maxP) : '');
        setMaxWaitlist(maxW != null ? String(maxW) : '');
        adoptKind(row);
      });
    }
  }, [initialTournamentId, adoptForfeit, adoptKind]);

  async function submit() {
    if (!name.trim()) {
      toast.error(t('organizer.tournaments.wizard.nameRequired'));
      return;
    }
    setSubmitting(true);
    try {
      const parsedMaxParticipants = maxParticipants ? Number(maxParticipants) : null;
      const parsedMaxWaitlist = maxWaitlist ? Number(maxWaitlist) : null;

      if (initialTournamentId) {
        // Resume flow — PATCH the existing draft
        const r = await apiRequest(apiUrl, `/api/v1/tournaments/${initialTournamentId}`, {
          method: 'PATCH',
          body: entrants.save({
            name: name.trim(),
            weapon: weapon || null,
            rulesetCode,
            rulesetVersion,
            penaltyRulesetId: penaltyRulesetId || null,
            forfeitRules: forfeit.patch(),
            color: color || null,
            maxParticipants: parsedMaxParticipants,
            maxWaitlist: parsedMaxWaitlist,
          }),
        });
        // Guard the response so a failed save surfaces a toast instead of
        // silently advancing the wizard and discarding the edits.
        const locked = !r.ok && needsAuditOf(r) !== null;
        setNeedsAudit(locked);
        if (!r.ok) {
          const message = locked
            ? null
            : (kindRefusal(r, t) ??
              rulesChangeRefusal(r, t) ??
              failureMessage(r, t, t('admin.common.updateFailed')));
          if (message) toast.error(message);
          return;
        }
        // The menu's Teams entry follows the Event's kinds of Tournament: read the list again.
        // The context keeps the newest answer, so an older read landing late cannot undo it.
        void refetchEvents();
        onCreated(initialTournamentId);
      } else {
        // Initial flow — POST new draft tournament
        const r = await apiRequest<{ id: string }>(
          apiUrl,
          `/api/v1/events/${eventId}/tournaments`,
          {
            method: 'POST',
            body: entrants.create({
              name: name.trim(),
              slug: slug || slugify(name),
              weapon: weapon || undefined,
              rulesetCode,
              rulesetVersion,
              penaltyRulesetId: penaltyRulesetId || undefined,
              forfeitRules: forfeit.patch(),
              color: color || undefined,
              maxParticipants: parsedMaxParticipants ?? undefined,
              maxWaitlist: parsedMaxWaitlist ?? undefined,
              // This create is the wizard's: the list offers "Resume setup" from here.
              wizardStep: 1,
            }),
          },
        );
        if (!r.ok) {
          // A slug already used on this event is the usual refusal, and the API
          // names it. Every one of them used to read "Create failed".
          const message = failureMessage(r, t, t('admin.common.createFailed'));
          if (message) toast.error(message);
          return;
        }
        const newUrl = `${window.location.pathname}?id=${r.data.id}&step=2`;
        window.history.replaceState(null, '', newUrl);
        void refetchEvents();
        onCreated(r.data.id);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
        {t('organizer.tournaments.wizard.basics')}
      </h2>

      <EntrantKindField {...entrants.field} />

      <label className="block">
        <span className="block text-xs font-medium text-foreground-secondary mb-1">
          {t('organizer.tournaments.wizard.name')}
        </span>
        <input
          data-testid="tournament-name"
          value={name}
          onChange={(e) => {
            const v = e.target.value;
            setName(v);
            if (!initialTournamentId) setSlug(slugify(v));
            if (!weaponTouched) {
              const m = matchWeapon(v, weaponOptions);
              if (m) setWeapon(m);
            }
          }}
          className="w-full rounded-md border border-border px-3 py-2 text-sm"
        />
      </label>

      <label className="block">
        <span className="block text-xs font-medium text-foreground-secondary mb-1">
          {t('organizer.tournaments.wizard.slug')}{' '}
          <span className="font-normal text-muted">
            {t('organizer.tournaments.wizard.slugAutoGenerated')}
          </span>
        </span>
        <input
          value={slug}
          onChange={(e) => setSlug(slugify(e.target.value))}
          disabled={!!initialTournamentId}
          className="w-full rounded-md border border-border px-3 py-2 text-sm font-mono disabled:bg-background"
        />
      </label>

      <label className="block">
        <span className="block text-xs font-medium text-foreground-secondary mb-1">
          {t('organizer.tournaments.wizard.weapon')}
        </span>
        <select
          value={weapon}
          onChange={(e) => {
            setWeapon(e.target.value);
            setWeaponTouched(true);
          }}
          aria-label={t('organizer.tournaments.wizard.weapon')}
          className="w-full rounded-md border border-border px-3 py-2 text-sm"
        >
          <option value="">{t('common.none')}</option>
          {/* Include a resumed draft's stored weapon even if it's no longer an
              active catalog entry, so it stays selected until changed. */}
          {(weapon && !weaponOptions.includes(weapon)
            ? [weapon, ...weaponOptions]
            : weaponOptions
          ).map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
      </label>

      <label className="block">
        <span className="block text-xs font-medium text-foreground-secondary mb-1">
          {t('organizer.tournaments.wizard.ruleset')}
        </span>
        <select
          value={`${rulesetCode}:${rulesetVersion ?? ''}`}
          onChange={(e) => {
            const [c, v] = e.target.value.split(':');
            setRulesetCode(c!);
            setRulesetVersion(v!);
          }}
          className="w-full rounded-md border border-border px-3 py-2 text-sm"
        >
          {(rulesetVersion
            ? withPinnedVersion(
                rulesets,
                { code: rulesetCode, version: rulesetVersion },
                (code, version) =>
                  t('organizer.tournaments.settings.rulesetEarlierEndRules', { code, version }),
              )
            : rulesets
          ).map((r) => (
            <option key={`${r.code}:${r.version}`} value={`${r.code}:${r.version}`}>
              {r.label}
            </option>
          ))}
        </select>
      </label>

      <PenaltyPickField
        value={penaltyRulesetId}
        options={penaltyRulesets}
        onChange={setPenaltyRulesetId}
      />
      {/* A team Tournament takes no forfeit rules (ruling 972): hidden, and not sent. */}
      {entrants.kind === 'individual' && (
        <TournamentForfeitRules {...forfeit.block} disabled={readOnly} />
      )}

      <fieldset className="space-y-2">
        <legend className="text-xs font-medium text-foreground-secondary">
          {t('organizer.tournaments.settings.colorLabel')}
        </legend>
        <div className="flex items-center gap-2">
          <TournamentColorDot color={color || null} size="md" />
          <select
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="flex-1 rounded-md border border-border px-3 py-2 text-sm"
          >
            <option value="">{t('organizer.tournaments.settings.colorNone')}</option>
            {TOURNAMENT_COLORS.map((c) => (
              <option key={c} value={c}>
                {statusLabel('color', c, t)}
              </option>
            ))}
          </select>
        </div>
        <p className="text-[11px] text-muted">{t('organizer.tournaments.settings.colorHelp')}</p>
      </fieldset>

      {/* The same caps as the settings Basics tab. */}
      <CapacityFields
        kind={entrants.kind}
        maxParticipants={maxParticipants}
        maxWaitlist={maxWaitlist}
        onMaxParticipants={setMaxParticipants}
        onMaxWaitlist={setMaxWaitlist}
      />

      {needsAudit && initialTournamentId && (
        <RulesChangeElsewhere tournamentId={initialTournamentId} tab="tournament" />
      )}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => void submit()}
          data-testid="tournament-create"
          disabled={submitting || !name.trim() || readOnly}
          title={readOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
          className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
        >
          {t('actions.next')}
        </button>
      </div>
    </div>
  );
}
