'use client';

import { useI18n } from '@myclash/next-i18n/client';
import {
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  TournamentColorDot,
  NameButton,
} from '@myclash/ui';
import { teamOutStatusOf } from '@myclash/types/team-out';
import type { ShownFinding } from '@myclash/types/team-rules';
import type { Team } from '../team-form';
import { TeamLogo } from './TeamLogoField';
import { TeamOutBadge } from './TeamOutBadge';
import { TeamRulesCell } from './TeamRulesCell';

interface TeamsTableProps {
  teams: Team[];
  /** The Event is archived: the server refuses every write, so no action is offered. */
  readOnly: boolean;
  onEdit: (team: Team) => void;
  onDelete: (team: Team) => void;
  /** "Accept as it is" on a row (slice 7a, Call 15). */
  onAccept: (team: Team, findings: ShownFinding[]) => Promise<void>;
  /** "Take out" on a team still in, "Bring back" on one out (slice 8, Call 84). */
  onTakeOut: (team: Team) => void;
  onBringBack: (team: Team) => void;
  /** The team whose Take out or Bring back waits for its answer: its button is off. */
  sendingOut: string | null;
}

/**
 * The teams of a Tournament: colour, logo, name (and the mark of a team out, Call 93), size, seed,
 * the verdict on the team rules, and the row's actions. The "Team rules" column shows only when the
 * list judges the teams: a Tournament with no rule answers `composition: null` and looks as before
 * (slice 7a, Call 17).
 */
export function TeamsTable(props: TeamsTableProps) {
  const { teams, readOnly } = props;
  const { t } = useI18n();
  const judged = teams.some((team) => team.composition !== null);
  return (
    <DataTable>
      <DataTableHead>
        <DataTableCell as="th">{t('organizer.teams.colColor')}</DataTableCell>
        <DataTableCell as="th">{t('organizer.teams.colLogo')}</DataTableCell>
        <DataTableCell as="th">{t('organizer.teams.colName')}</DataTableCell>
        <DataTableCell as="th">{t('organizer.teams.colSize')}</DataTableCell>
        <DataTableCell as="th">{t('organizer.teams.colSeed')}</DataTableCell>
        {judged && <DataTableCell as="th">{t('organizer.teams.composition.column')}</DataTableCell>}
        {!readOnly && <DataTableCell as="th">{t('organizer.teams.colActions')}</DataTableCell>}
      </DataTableHead>
      <tbody>
        {teams.map((team) => (
          <TeamRow key={team.id} {...props} team={team} judged={judged} />
        ))}
      </tbody>
    </DataTable>
  );
}

/**
 * One team's row; `judged`: the "Team rules" column shows. The status is read once, through
 * `teamOutStatusOf`, for the badge, the button's word, the handler it calls and the `expected` the
 * press sends: a team with no `outStatus`, or a word the page does not know, reads as in. A space
 * before the badge keeps "Lyon Blades Withdrawn" two words in the accessible name (a flex box does
 * not paint it).
 */
function TeamRow(props: TeamsTableProps & { team: Team; judged: boolean }) {
  const { judged, readOnly, onEdit, onDelete, onAccept } = props;
  const team: Team = { ...props.team, outStatus: teamOutStatusOf(props.team.outStatus) };
  return (
    <DataTableRow data-testid="team-row">
      <DataTableCell>
        <TournamentColorDot color={team.color} />
      </DataTableCell>
      <DataTableCell>
        <TeamLogo
          url={team.logoUrl}
          name={team.name}
          className="h-8 w-8 rounded-full border border-border"
        />
      </DataTableCell>
      <DataTableCell className="font-semibold text-foreground">
        <TeamName team={team} onEdit={readOnly ? null : () => onEdit(team)} />
      </DataTableCell>
      <DataTableCell className="tabular-nums">{team.size}</DataTableCell>
      <DataTableCell className="tabular-nums">{team.seed ?? '—'}</DataTableCell>
      {judged && (
        <DataTableCell>
          <TeamRulesCell
            team={team}
            onAccept={readOnly ? undefined : (findings) => onAccept(team, findings)}
          />
        </DataTableCell>
      )}
      {!readOnly && (
        <DataTableCell>
          <RowActions
            out={team.outStatus !== null}
            sending={props.sendingOut === team.id}
            waiting={props.sendingOut !== null}
            onEdit={() => onEdit(team)}
            onOut={() =>
              team.outStatus !== null ? props.onBringBack(team) : props.onTakeOut(team)
            }
            onDelete={() => onDelete(team)}
          />
        </DataTableCell>
      )}
    </DataTableRow>
  );
}

/** The team's name, which opens what its Edit button opens, and whether it is out. */
function TeamName({ team, onEdit }: { team: Team; onEdit: (() => void) | null }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <NameButton onClick={() => onEdit?.()} disabled={onEdit === null}>
        {team.name}
      </NameButton>
      {team.outStatus !== null && ' '}
      <TeamOutBadge outStatus={team.outStatus} />
    </span>
  );
}

const OUTLINED =
  'rounded-md border border-border px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background';

/**
 * Edit, then "Take out" (a team in) or "Bring back" (a team out), then Delete. `sending`: this
 * row's out press waits for its answer, so its button is off and busy. `waiting`: some row's press
 * waits: one press at a time, so every out button is off until it answers, never a press that
 * does nothing.
 */
function RowActions(props: {
  out: boolean;
  sending: boolean;
  waiting: boolean;
  onEdit: () => void;
  onOut: () => void;
  onDelete: () => void;
}) {
  const { out, sending, waiting, onEdit, onOut, onDelete } = props;
  const { t } = useI18n();
  return (
    <span className="flex items-center gap-2">
      <button type="button" onClick={onEdit} className={OUTLINED}>
        {t('actions.edit')}
      </button>
      <button
        type="button"
        onClick={onOut}
        disabled={waiting}
        aria-busy={sending || undefined}
        className={`${OUTLINED} disabled:cursor-not-allowed disabled:opacity-50`}
      >
        {out ? t('organizer.teams.out.bringBack') : t('organizer.teams.out.takeOut')}
      </button>
      <button
        type="button"
        onClick={onDelete}
        className="rounded-md px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10"
      >
        {t('actions.delete')}
      </button>
    </span>
  );
}
