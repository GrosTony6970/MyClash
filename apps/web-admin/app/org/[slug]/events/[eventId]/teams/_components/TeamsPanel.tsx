'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { Button, EmptyState, useConfirm } from '@myclash/ui';
import { useState } from 'react';
import { holdsRatingRule, type TeamRuleKind } from '@myclash/types/team-rules';
import { PageAlert, errorOutcome, successOutcome, type Outcome } from '@/components/PageAlert';
import { DuelSeatsLines } from '../../tournaments/_shared/DuelSeatsWarning';
import { createBody, type Team, type TeamForm, type TeamTournament } from '../team-form';
import { ratingsRefreshRefusal, teamRefusal, teamWriteRefusal } from '../team-refusal';
import { ratingsNotReadOf, useTeams, type TeamSave } from '../useTeams';
import { TeamDialog } from './TeamDialog';
import { TeamsTable } from './TeamsTable';

/** Sets the panel's one outcome: a new answer replaces the last (`PageAlert`); null clears it. */
type Say = (outcome: Outcome | null) => void;
type Translate = ReturnType<typeof useI18n>['t'];

/** A refused save in words, a members write taken first said too; `ofTeam`: see TeamDialog. */
function saveRefusal(write: TeamSave, ofTeam: boolean, t: Translate): string | null {
  if (write.ok) return null;
  const worded = ofTeam ? teamWriteRefusal : teamRefusal;
  const refused = worded(write.failure, t, t('organizer.teams.saveError'));
  if (!refused || !('membersSaved' in write)) return refused;
  return `${t('organizer.teams.membersSaved')} ${refused}`;
}

/**
 * "Accept as it is" on a row (Calls 15, 36): the list read again; a refusal in the reader's words
 * (`team_rule_holds`, `team_rule_not_acceptable`, the rules unreadable); a taken one clears the
 * last outcome.
 */
function useAcceptAsItIs(teams: Pick<ReturnType<typeof useTeams>, 'accept'>, say: Say) {
  const { t } = useI18n();
  return async (team: Team, kinds: TeamRuleKind[]) => {
    const done = await teams.accept(team.id, kinds);
    const error = t('organizer.teams.saveError');
    const refused = done.ok ? null : teamWriteRefusal(done.failure, t, error);
    say(refused ? errorOutcome(refused) : null);
  };
}

/**
 * The writes of the Teams panel and what each came to: a save from the dialog (which keeps its own
 * refusal), "Accept as it is" on a row, and a delete asked first (whose answers are the page's,
 * said through `say`).
 */
function useTeamActions(tournamentId: string, say: Say) {
  const { t } = useI18n();
  const teams = useTeams(tournamentId);
  const { confirm, confirmDialog } = useConfirm();
  // Call 33: the last taken members write named members whose rating HEMA Ratings could not give.
  const [ratingsNotRead, setRatingsNotRead] = useState(false);

  /** `loaded`: the team as the dialog loaded it; null for a new one. `accept`: "Save and accept". */
  async function submit(loaded: Team | null, form: TeamForm, accept?: TeamRuleKind[]) {
    const done: TeamSave = loaded
      ? await teams.save(loaded, form, accept)
      : await teams.create(createBody(form));
    if (done.ok) {
      say(successOutcome(loaded ? t('organizer.teams.saved') : t('organizer.teams.created')));
    }
    setRatingsNotRead((last) => ratingsNotReadOf(done) ?? last);
    return done;
  }

  const accept = useAcceptAsItIs(teams, say);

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
    accept,
    refusalOf: (write: TeamSave, ofTeam: boolean) => saveRefusal(write, ofTeam, t),
    remove,
    confirmDialog,
    loadError,
    ratingsNotRead,
  };
}

/**
 * "Refresh ratings" (slice 7a, Call 7): how many ratings were read, and the accepted teams whose
 * numbers moved; a refusal in the reader's words (`ratingsRefreshRefusal`). A team whose acceptance it
 * cancelled (Call 34) says so from the list read again. One press at a time.
 */
function useRatingsRefresh(teams: Pick<ReturnType<typeof useTeams>, 'refreshRatings'>, say: Say) {
  const { t } = useI18n();
  const [refreshing, setRefreshing] = useState(false);
  async function refresh() {
    setRefreshing(true);
    const r = await teams.refreshRatings().finally(() => setRefreshing(false));
    if (!r.ok) {
      const refused = ratingsRefreshRefusal(r, t, t('organizer.teams.composition.refreshError'));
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

/** "1 Longsword · 2 Rapier": each number with a label, a number with none left out (slice 7c). */
const seatWeaponItems = (list: readonly (string | null)[]) =>
  list.flatMap((name, i) => (name ? [`${i + 1} ${name}`] : [])).join(' · ');

/**
 * The lines above the table: the Tournament's weapon label per number, when it holds one (slice
 * 7c); the teams short of seats for the series of duels; stored team rules that cannot be read, a
 * fact of the Tournament said once, not on each row (Call 10); and, after a taken members write,
 * that HEMA Ratings could not be read for its new members (Call 33), until the next members write
 * or a reload.
 */
function TeamsNotices(props: {
  teams: Team[];
  tournament: TeamTournament;
  ratingsNotRead: boolean;
}) {
  const { teams, tournament, ratingsNotRead } = props;
  const { t } = useI18n();
  const unreadable = teams.some((team) => team.composition?.rulesUnreadable);
  const { seatWeapons } = tournament;
  return (
    <>
      {seatWeapons.length > 0 && (
        <p className="text-sm text-foreground-secondary" data-testid="seat-weapons-line">
          {t('organizer.teams.seatWeapons.line', { list: seatWeaponItems(seatWeapons) })}
        </p>
      )}
      <DuelSeatsLines teams={teams} teamDuels={tournament.teamDuels} />
      {unreadable && (
        <p role="status" className="text-xs font-medium text-warning">
          {t('organizer.teams.rules.unreadable')}
        </p>
      )}
      {ratingsNotRead && (
        <p role="status" className="text-xs font-medium text-warning">
          {t('organizer.teams.composition.ratingsNotRead')}
        </p>
      )}
    </>
  );
}

/** The table, or the empty state once the list is read and holds no team. */
function TeamsList(props: {
  actions: ReturnType<typeof useTeamActions>;
  readOnly: boolean;
  onEdit: (team: Team) => void;
}) {
  const { actions, readOnly, onEdit } = props;
  const { t } = useI18n();
  const { teams } = actions;
  if (!teams.loading && teams.teams.length === 0 && !teams.loadFailure) {
    return (
      <EmptyState title={t('organizer.teams.empty')} description={t('organizer.teams.emptyHint')} />
    );
  }
  return (
    <TeamsTable
      teams={teams.teams}
      readOnly={readOnly}
      onEdit={onEdit}
      onDelete={(team) => void actions.remove(team)}
      onAccept={actions.accept}
    />
  );
}

/** One team Tournament's teams: the table, the writes above it, and each row's Edit and Delete. */
export function TeamsPanel(props: { tournament: TeamTournament; readOnly: boolean }) {
  const { tournament, readOnly } = props;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const actions = useTeamActions(tournament.id, setOutcome);
  const { teams } = actions;
  // The dialog open: a new team (id null), or the team edited, read from the list each render.
  const [editing, setEditing] = useState<{ teamId: string | null } | null>(null);
  const edited = teams.teams.find((team) => team.id === editing?.teamId) ?? null;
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
      <TeamsNotices
        teams={teams.teams}
        tournament={tournament}
        ratingsNotRead={actions.ratingsNotRead}
      />
      <TeamsList
        actions={actions}
        readOnly={readOnly}
        onEdit={(team) => setEditing({ teamId: team.id })}
      />
      {editing && (editing.teamId === null || edited) && (
        <TeamDialog
          key={editing.teamId ?? 'new'}
          team={edited}
          teams={teams.teams}
          defaultSize={tournament.teamDefaultSize}
          seatWeapons={tournament.seatWeapons}
          onClose={() => setEditing(null)}
          onSubmit={(form, loaded, accept) => actions.submit(loaded, form, accept)}
          onLogo={edited ? teams.logoOf(edited.id) : undefined}
          refusalOf={actions.refusalOf}
        />
      )}
      {actions.confirmDialog}
    </section>
  );
}
