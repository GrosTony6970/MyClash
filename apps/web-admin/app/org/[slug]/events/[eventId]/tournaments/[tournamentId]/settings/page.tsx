'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { AdminPageHeader, useLeaveGuard } from '@myclash/ui';
import { apiRequest, isApiForbidden } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { TournamentTab } from './_components/TournamentTab';
import { MatchRulesTab } from './_components/MatchRulesTab';
import { ScoringPadTab } from './_components/ScoringPadTab';
import { RulesetValuesTab } from './_components/RulesetValuesTab';
import { LocksTab } from './_components/LocksTab';
import { RecapTab } from './_components/RecapTab';
import { RulesetDriftBanner } from './_components/RulesetDriftBanner';
import { TeamRulesTab } from './_components/TeamRulesTab';
import { TeamsNowBreaking } from './_components/TeamsNowBreaking';
import { TournamentVenuesEditor } from '../../_components/TournamentVenuesEditor';
import { BackLink } from '@/components/BackLink';
import { useEventStatus } from '../../../_hooks/useEventStatus';

const apiUrl = getPublicApiUrl();

type TabKey =
  | 'tournament'
  | 'format'
  | 'match-rules'
  | 'team-rules'
  | 'scoring-pad'
  | 'ruleset-values'
  | 'locks'
  | 'recap';

/**
 * The tabs, cut as the creation wizard is (wizard plan, decision 17): Tournament, Format, Match
 * rules, then what the wizard leaves to the settings. `team`: listed for a team Tournament only
 * (slice 7a, Call 21; decision 17b).
 */
const TABS: Array<{ key: TabKey; labelKey: string; team?: true }> = [
  { key: 'tournament', labelKey: 'organizer.tournaments.settings.tabs.tournament' },
  { key: 'format', labelKey: 'organizer.tournaments.settings.tabs.format' },
  { key: 'match-rules', labelKey: 'organizer.tournaments.settings.tabs.matchRules' },
  { key: 'team-rules', labelKey: 'organizer.tournaments.settings.teamRules', team: true },
  { key: 'scoring-pad', labelKey: 'organizer.tournaments.settings.tabs.scoringPad' },
  { key: 'ruleset-values', labelKey: 'organizer.tournaments.settings.tabs.rulesetValues' },
  { key: 'locks', labelKey: 'organizer.tournaments.settings.locks' },
  { key: 'recap', labelKey: 'organizer.tournaments.settings.recap' },
];

/** The one list of tabs for a Tournament of `kind` (null until read): the nav, the hash and the section read it. */
const tabsFor = (kind: string | null) => TABS.filter((tab) => !tab.team || kind === 'team');

function readHashTab(tabs: typeof TABS): TabKey {
  if (typeof window === 'undefined') return 'tournament';
  const hash = window.location.hash.replace('#', '');
  return tabs.find((tab) => tab.key === hash)?.key ?? 'tournament';
}

export default function TournamentSettingsPage() {
  const { t } = useI18n();

  const params = useParams<{ slug: string; eventId: string; tournamentId: string }>();
  const router = useRouter();
  // An archived Event: the server refuses every save here but the Recap's (rulings 377, 379).
  const { isReadOnly } = useEventStatus(params.eventId);
  // The open tab holds edits not saved yet (O15). Each tab reads afresh when it opens, so a
  // switch, a link or closing the browser tab asks first.
  const [dirty, setDirty] = useState(false);
  const { askToLeave, confirmDialog } = useLeaveGuard(dirty, { t, navigate: router.push });
  // Each save of the rules: the drift banner reads again (revision 10 fold 7), and so does the
  // header, so a change of kind on the Tournament tab lists or drops the "Team rules" tab at once.
  const [rulesSavedAt, setRulesSavedAt] = useState(0);
  const { name, setName, mayEdit, kind } = useTournamentHeader(params.tournamentId, rulesSavedAt);
  const tabs = tabsFor(kind);
  // Below admin, the server refuses every save here, the Recap's too (rulings 101-103).
  const adminOnly = mayEdit ? undefined : t('organizer.tournaments.settings.adminOnly');
  const tab = {
    tournamentId: params.tournamentId,
    readOnly: isReadOnly || !mayEdit,
    readOnlyWhy: isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : adminOnly,
    onDirtyChange: setDirty,
    onRulesSaved: () => setRulesSavedAt((n) => n + 1),
  };
  const [active, setActive] = useState<TabKey>('tournament');

  useEffect(() => {
    // Again once the kind is read: `#team-rules` opens its tab on a team Tournament only.
    const listed = tabsFor(kind);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync active tab from window.location.hash on mount (SSR-safe initial 'tournament', client reads real hash)
    setActive(readHashTab(listed));
    function onHash() {
      setActive(readHashTab(listed));
    }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [kind]);

  async function selectTab(key: TabKey) {
    if (key === active || !(await askToLeave())) return;
    // eslint-disable-next-line react-hooks/immutability -- intentional navigation side effect; setting location.hash fires hashchange which updates state
    window.location.hash = `#${key}`;
  }

  return (
    <main className="mx-auto w-full max-w-5xl px-6 py-12 lg:px-8">
      <BackLink
        href={`/org/${params.slug}/events/${params.eventId}/tournaments`}
        label={t('organizer.tournaments.settings.backToList')}
      />
      <div className="mt-4">
        <AdminPageHeader
          eyebrow={t('organizer.tournaments.settings.eyebrow')}
          title={name ?? t('organizer.tournaments.settings.title')}
          subtitle={t('organizer.tournaments.settings.subtitle')}
        />
      </div>
      {adminOnly && (
        <p
          role="status"
          className="mt-4 rounded-md border border-border px-4 py-3 text-sm text-foreground-secondary"
        >
          {adminOnly}
        </p>
      )}

      <RulesetDriftBanner {...tab} rulesSavedAt={rulesSavedAt} />
      <TeamsNowBreaking tournamentId={params.tournamentId} savedAt={rulesSavedAt} kind={kind} />

      <div className="mt-6 grid grid-cols-[200px_1fr] gap-8">
        <nav
          aria-label={t('admin.orgTournaments.settingsSectionsNav')}
          className="flex flex-col gap-1"
        >
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => void selectTab(tab.key)}
              className={[
                'text-left px-3 py-2 rounded-md text-sm font-medium transition-colors',
                active === tab.key
                  ? 'bg-accent text-accent-foreground'
                  : 'text-foreground-secondary hover:bg-background',
              ].join(' ')}
            >
              {t(tab.labelKey)}
            </button>
          ))}
        </nav>

        <section>
          {active === 'tournament' && <TournamentTab {...tab} onNameSaved={setName} />}
          {active === 'match-rules' && <MatchRulesTab {...tab} />}
          {active === 'team-rules' && <TeamRulesTab {...tab} />}
          {active === 'format' && <TournamentVenuesEditor {...tab} eventId={params.eventId} />}
          {active === 'scoring-pad' && (
            <ScoringPadTab {...tab} onOpenMatchRules={() => void selectTab('match-rules')} />
          )}
          {active === 'ruleset-values' && <RulesetValuesTab {...tab} />}
          {active === 'locks' && <LocksTab {...tab} />}
          {active === 'recap' && (
            <RecapTab tournamentId={params.tournamentId} closedWhy={adminOnly} />
          )}
        </section>
      </div>
      {confirmDialog}
    </main>
  );
}

/**
 * The Tournament's name, for the header; null until it is read, and if the read fails. The
 * setter takes the name the Tournament tab saved: the header used to keep the old one.
 *
 * `mayEdit` is false when the read says its reader is below admin, or when the API refuses the
 * read itself (a read_only member): the server refuses them every save here (ruling 101). A read
 * that does not say (pending, failed, an edge's 403) leaves the page open: the server still refuses.
 *
 * `kind` is the Tournament's kind of entrant (`entrant_kind`), null until read: the "Team rules"
 * tab is listed for a team Tournament only. Read again on each taken save (`savedAt`): the
 * Tournament tab can change the kind, and the tab list follows it with no reload. That read leaves a name already set.
 */
function useTournamentHeader(tournamentId: string, savedAt: number) {
  const [name, setName] = useState<string | null>(null);
  const [mayEdit, setMayEdit] = useState(true);
  const [kind, setKind] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void apiRequest<{ name?: string; viewer_may_edit?: boolean; entrant_kind?: string }>(
      apiUrl,
      `/api/v1/tournaments/${tournamentId}`,
    ).then((r) => {
      if (!current) return;
      if (r.ok) {
        // A name the Tournament tab saved (`setName`) stays: one writer of it. A read gives the name only
        // while none is set, so a save taken before the first read landed still gets it.
        setName((prev) => prev ?? r.data.name ?? null);
        setKind(r.data.entrant_kind ?? null);
      }
      setMayEdit(r.ok ? r.data.viewer_may_edit !== false : !isApiForbidden(r));
    });
    return () => {
      current = false;
    };
  }, [tournamentId, savedAt]);
  return { name, setName, mayEdit, kind };
}
