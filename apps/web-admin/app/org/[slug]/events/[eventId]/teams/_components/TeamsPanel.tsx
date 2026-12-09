'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { Button, EmptyState, useConfirm } from '@myclash/ui';
import { useState } from 'react';
import { holdsRatingRule } from '@myclash/types/team-rules';
import { PageAlert, errorOutcome, successOutcome, type Outcome } from '@/components/PageAlert';
import { DuelSeatsLines } from '../../tournaments/_shared/DuelSeatsWarning';
import { createBody, type Team, type TeamForm, type TeamTournament } from '../team-form';
import { teamRefusal, teamWriteRefusal } from '../team-refusal';
import { useTeams, type TeamSave } from '../useTeams';
import { TeamDialog } from './TeamDialog';
import { TeamsTable } from './TeamsTable';

/** Sets the panel's one outcome: a new answer replaces the last (`PageAlert`). */
type Say = (outcome: Outcome) => void;

/**
 * The writes of the Teams panel and what each came to: a save from the dialog (which keeps its own
 * refusal), and a delete asked first (whose answer is the page's, said through `say`).
 */
function useTeamActions(tournamentId: string, say: Say) {
  const { t } = useI18n();
  const teams = useTeams(tournamentId);
  const { confirm, confirmDialog } = useConfirm();

  /** `loaded`: the team as the dialog loaded it; null for a new one. */
  async function submit(loaded: Team | null, form: TeamForm): Promise<TeamSave> {
    const done = loaded ? await teams.save(loaded, form) : await teams.create(createBody(form));
    const saved = loaded ? t('organizer.teams.saved') : t('organizer.teams.created');
    if (done.ok) say(successOutcome(saved));
    return done;
  }

  /** A refused save in words, a members write taken first said too; `ofTeam`: see TeamDialog. */
  function refusalOf(write: TeamSave, ofTeam: boolean): string | null {
    if (write.ok) return null;
    const worded = ofTeam ? teamWriteRefusal : teamRefusal;
    const refused = worded(write.failure, t, t('organizer.teams.saveError'));
    if (!refused || !('membersSaved' in write)) return refused;
    return `${t('organizer.teams.membersSaved')} ${refused}`;
  }

  async function remove(team: Team) {
    const sure = await confirm({
      title: t('organizer.teams.deleteTitle', { name: team.name }),
      description: t('organizer.teams.deleteBody'),
      confirmLabel: t('organizer.teams.deleteYes'),
      cancelLabel: t('actions.cancel'),
      danger: true,
    });
    if (!sure) return;
    const done = await teams.remove(team.id);
    const error = t('organizer.teams.deleteError');
    const refused = done.ok ? null : teamWriteRefusal(done.failure, t, error);
    say(refused ? errorOutcome(refused) : successOutcome(t('organizer.teams.deleted')));
  }

  const loadError = teams.loadFailure
    ? teamRefusal(teams.loadFailure, t, t('organizer.teams.loadError'))
    : null;
  return {
    teams,
    submit,
    refusalOf,
    remove,
    confirmDialog,
    loadError,
  };
}

/**
 * "Refresh ratings" (slice 7a, Call 7): how many ratings were read, and the accepted teams whose
 * numbers moved; a refusal in the reader's words (`TEAM_REFUSALS`). A team whose acceptance it
 * cancelled (Call 34) says so from the list read again. One press at a time.
 */
function useRatingsRefresh(teams: Pick<ReturnType<typeof useTeams>, 'refreshRatings'>, say: Say) {
  const { t } = useI18n();
  const [refreshing, setRefreshing] = useState(false);
  async function refresh() {
    setRefreshing(true);
    const r = await teams.refreshRatings().finally(() => setRefreshing(false));
    if (!r.ok) {
      const refused = teamRefusal(r, t, t('organizer.teams.composition.refreshError'));
      if (refused) say(errorOutcome(refused));
      return;
    }
    const { members, acceptedMoved } = r.data;
    const moved = acceptedMoved.length
      ? [t('organizer.teams.composition.acceptedMoved', { names: acceptedMoved.join(', ') })]
      : [];
    const said = [t('organizer.teams.composition.refreshed', { count: members }), ...moved];
    say(successOutcome(said.join(' ')));
  }
  return { refresh, refreshing };
}

/**
 * The writes above the table: Add, and "Refresh ratings" when the Tournament holds a rating rule
 * and a weapon (Call 7): the route refuses without either. None on an archived Event, whose server
 * refuses every write.
 */
function TeamsToolbar(props: {
  readOnly: boolean;
  tournament: TeamTournament;
  teams: Pick<ReturnType<typeof useTeams>, 'refreshRatings'>;
  say: Say;
  onAdd: () => void;
}) {
  const { tournament } = props;
  const { t } = useI18n();
  const ratings = useRatingsRefresh(props.teams, props.say);
  if (props.readOnly) return null;
  const rated = tournament.weapon !== null && holdsRatingRule(tournament.teamRules ?? []);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" onClick={props.onAdd}>
        {t('organizer.teams.add')}
      </Button>
      {rated && (
        <Button
          size="sm"
          variant="outline"
          disabled={ratings.refreshing}
          onClick={() => void ratings.refresh()}
        >
          {t('organizer.teams.composition.refresh')}
        </Button>
      )}
    </div>
  );
}

/**
 * The lines above the table: the teams short of seats for the series of duels, and stored team
 * rules that cannot be read, a fact of the Tournament said once, not on each row (Call 10).
 */
function TeamsNotices({ teams, tournament }: { teams: Team[]; tournament: TeamTournament }) {
  const { t } = useI18n();
  const unreadable = teams.some((team) => team.composition?.rulesUnreadable);
  return (
    <>
      <DuelSeatsLines teams={teams} teamDuels={tournament.teamDuels} />
      {unreadable && (
        <p role="status" className="text-xs font-medium text-warning">
          {t('organizer.teams.rules.unreadable')}
        </p>
      )}
    </>
  );
}

/** One team Tournament's teams: the table, the writes above it, and each row's Edit and Delete. */
export function TeamsPanel(props: { tournament: TeamTournament; readOnly: boolean }) {
  const { tournament, readOnly } = props;
  const { t } = useI18n();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const actions = useTeamActions(tournament.id, setOutcome);
  const { teams } = actions;
  // The dialog open: a new team (id null), or the team edited, read from the list each render.
  const [editing, setEditing] = useState<{ teamId: string | null } | null>(null);
  const edited = teams.teams.find((team) => team.id === editing?.teamId) ?? null;
  const empty = !teams.loading && teams.teams.length === 0 && !teams.loadFailure;
  return (
    <section className="space-y-4">
      <PageAlert outcome={actions.loadError ? errorOutcome(actions.loadError) : outcome} />
      <TeamsToolbar
        readOnly={readOnly}
        tournament={tournament}
        teams={teams}
        say={setOutcome}
        onAdd={() => setEditing({ teamId: null })}
      />
      <TeamsNotices teams={teams.teams} tournament={tournament} />
      {empty ? (
        <EmptyState
          title={t('organizer.teams.empty')}
          description={t('organizer.teams.emptyHint')}
        />
      ) : (
        <TeamsTable
          teams={teams.teams}
          readOnly={readOnly}
          onEdit={(team) => setEditing({ teamId: team.id })}
          onDelete={(team) => void actions.remove(team)}
        />
      )}
      {editing && (editing.teamId === null || edited) && (
        <TeamDialog
          key={editing.teamId ?? 'new'}
          team={edited}
          teams={teams.teams}
          defaultSize={tournament.teamDefaultSize}
          onClose={() => setEditing(null)}
          onSubmit={(form, loaded) => actions.submit(loaded, form)}
          onLogo={edited ? teams.logoOf(edited.id) : undefined}
          refusalOf={actions.refusalOf}
        />
      )}
      {actions.confirmDialog}
    </section>
  );
}
