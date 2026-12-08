'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { Button, EmptyState, useConfirm } from '@myclash/ui';
import { useState } from 'react';
import { PageAlert, errorOutcome, successOutcome, type Outcome } from '@/components/PageAlert';
import { DuelSeatsLines } from '../../tournaments/_shared/DuelSeatsWarning';
import { createBody, type Team, type TeamForm, type TeamTournament } from '../team-form';
import { teamRefusal, teamWriteRefusal } from '../team-refusal';
import { useTeams, type TeamSave } from '../useTeams';
import { TeamDialog } from './TeamDialog';
import { TeamsTable } from './TeamsTable';

/**
 * The writes of the Teams panel and what each came to: a save from the dialog (which keeps its own
 * refusal), and a delete asked first (whose answer is the page's).
 */
function useTeamActions(tournamentId: string) {
  const { t } = useI18n();
  const teams = useTeams(tournamentId);
  const { confirm, confirmDialog } = useConfirm();
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  /** `loaded`: the team as the dialog loaded it; null for a new one. */
  async function submit(loaded: Team | null, form: TeamForm): Promise<TeamSave> {
    const done = loaded ? await teams.save(loaded, form) : await teams.create(createBody(form));
    const saved = loaded ? t('organizer.teams.saved') : t('organizer.teams.created');
    if (done.ok) setOutcome(successOutcome(saved));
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
    setOutcome(refused ? errorOutcome(refused) : successOutcome(t('organizer.teams.deleted')));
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
    outcome: loadError ? errorOutcome(loadError) : outcome,
  };
}

/** One team Tournament's teams: the table, Add, and each row's Edit and Delete. */
export function TeamsPanel(props: { tournament: TeamTournament; readOnly: boolean }) {
  const { tournament, readOnly } = props;
  const { t } = useI18n();
  const actions = useTeamActions(tournament.id);
  const { teams } = actions;
  // The dialog open: a new team (id null), or the team edited, read from the list each render.
  const [editing, setEditing] = useState<{ teamId: string | null } | null>(null);
  const edited = teams.teams.find((team) => team.id === editing?.teamId) ?? null;
  const empty = !teams.loading && teams.teams.length === 0 && !teams.loadFailure;
  return (
    <section className="space-y-4">
      <PageAlert outcome={actions.outcome} />
      {!readOnly && (
        <Button size="sm" onClick={() => setEditing({ teamId: null })}>
          {t('organizer.teams.add')}
        </Button>
      )}
      <DuelSeatsLines teams={teams.teams} teamDuels={tournament.teamDuels} />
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
