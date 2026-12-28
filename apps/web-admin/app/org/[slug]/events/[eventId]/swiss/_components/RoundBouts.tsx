'use client';

/**
 * The bouts of one Swiss round, each with the referee of each role (ruling 1070): the place where one
 * bout is corrected, a fought one included. The cards above it assign a whole round and leave alone a
 * bout that has started.
 *
 * What a bout is (code, piste, Fighters) comes from the Swiss view; its status and who referees it
 * come from the referee board, the read of the cards: after a save the board is read again, so the
 * cards and this list say the same thing.
 */

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { CollapsibleSection, StatusBadge, matchStatusSemantic, statusLabel } from '@myclash/ui';
import { RefereeWriteNotice } from '@/components/RefereeRefusalNotice';
import { RoleRefereeSelect } from '@/components/RoleRefereeSelect';
import { putBoutRole, useRefereeWrite } from '@/hooks/useRefereeWrite';
import { refereeRoleName } from '@/lib/referee-role-name';
import { holdersOfRole, offeredFor, type RoleHolders } from '@/lib/role-holders';
import type {
  AssignmentBoardCandidate,
  AssignmentBoardPool,
} from '../../referees/_components/useAssignmentBoard';
import type { SwissAdminMatch, SwissAdminRound } from '../useSwissAdmin';
import { BoutLink } from './BoutLink';

type Crew = NonNullable<AssignmentBoardPool['boutCrews']>[number];

/**
 * One choice sent to the bout door, then the board read again. Each role of each bout has its own:
 * what the server says stands beside the choice it is about, and a change on another bout leaves one
 * that waits for the organiser as it is.
 */
function useBoutChoice(matchId: string, role: string, reload: () => Promise<void>) {
  const write = useRefereeWrite();
  // A choice the server has not settled: it stays on the screen while the organiser confirms it.
  const [choice, setChoice] = useState<{ refereeId: string | null } | null>(null);

  function choose(refereeId: string | null) {
    const next = { refereeId };
    setChoice(next);
    // Another choice may have been made since: only this one is put back.
    const settled = () => setChoice((now) => (now === next ? null : now));
    void putBoutRole(write, matchId, role, refereeId, (answer) => {
      if (answer) void reload().finally(settled);
      else settled();
    });
  }
  return { write, choice, choose };
}

/** The round's live bouts: the board gives a voided one no crew, so it is not listed. */
function boutsOf(
  round: SwissAdminRound,
  units: readonly AssignmentBoardPool[],
): Array<{ match: SwissAdminMatch; crew: Crew }> {
  const crewById = new Map(
    units.flatMap((unit) => unit.boutCrews ?? []).map((c) => [c.matchId, c]),
  );
  return round.matches.flatMap((match) => {
    const crew = crewById.get(match.id);
    return crew ? [{ match, crew }] : [];
  });
}

interface Role {
  id: string;
  name: string;
  offered: readonly AssignmentBoardCandidate[];
}

/** The roles the round's places accept, each with its name and whom it offers. */
function rolesOf(
  units: readonly AssignmentBoardPool[],
  candidates: readonly AssignmentBoardCandidate[],
  nameOfRole: (id: string) => string,
): Role[] {
  const ids = units.flatMap((unit) => unit.roleSlots.flatMap((slot) => slot.allowedSkillIds));
  return [...new Set(ids)].map((id) => ({
    id,
    name: nameOfRole(id),
    offered: offeredFor(id, candidates, (c) => c.qualifications.map((q) => q.role)),
  }));
}

interface RoundBoutsProps {
  round: SwissAdminRound;
  /** The round's units on the referee board, one per piste. */
  units: readonly AssignmentBoardPool[];
  nameOf: (registrationId: string | null) => string;
  candidates: readonly AssignmentBoardCandidate[];
  skillNameById: ReadonlyMap<string, string>;
  isReadOnly: boolean;
  /** The referee board is locked: the server refuses every change (ADR-019). */
  locked: boolean;
  /** Reads the referee board again. */
  reload: () => Promise<void>;
}

export function RoundBouts(props: RoundBoutsProps) {
  const { t } = useI18n();
  const bouts = boutsOf(props.round, props.units);
  // A round that waits is staffed whole, by its cards: its bouts matter once some were fought.
  const [open, setOpen] = useState(() => bouts.some(({ crew }) => crew.started));
  if (bouts.length === 0) return null;

  return (
    <CollapsibleSection
      open={open}
      onToggle={() => setOpen(!open)}
      headerClassName="rounded-md border border-border bg-surface px-3 py-2"
      header={
        <span className="text-sm font-medium text-foreground">
          {t('organizer.swiss.referees.boutsTitle', { count: String(bouts.length) })}
        </span>
      }
      bodyClassName="mt-2 space-y-2"
    >
      <BoutList bouts={bouts} {...props} />
    </CollapsibleSection>
  );
}

function BoutList({
  bouts,
  units,
  nameOf,
  candidates,
  skillNameById,
  isReadOnly,
  locked,
  reload,
}: RoundBoutsProps & { bouts: ReturnType<typeof boutsOf> }) {
  const { t } = useI18n();
  const roles = rolesOf(units, candidates, (id) => refereeRoleName(id, t, skillNameById));
  return (
    <>
      {!isReadOnly && (
        <p className="text-xs text-foreground-secondary">
          {locked
            ? t('organizer.refereeBoard.boardLocked')
            : t('organizer.swiss.referees.boutsExplainer')}
        </p>
      )}
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {bouts.map(({ match, crew }) => (
          <BoutRow
            key={match.id}
            match={match}
            crew={crew}
            fighters={`${nameOf(match.redRegistrationId)} – ${nameOf(match.blueRegistrationId)}`}
            roles={roles}
            disabled={isReadOnly || locked}
            reload={reload}
          />
        ))}
      </ul>
    </>
  );
}

interface BoutRowProps {
  match: SwissAdminMatch;
  crew: Crew;
  fighters: string;
  roles: readonly Role[];
  disabled: boolean;
  reload: () => Promise<void>;
}

function BoutRow({ match, crew, fighters, roles, disabled, reload }: BoutRowProps) {
  const { t } = useI18n();
  return (
    <li className="space-y-2 px-4 py-3 text-sm">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <BoutLink matchId={match.id} code={match.roundCode} />
        <span className="font-medium text-foreground">{fighters}</span>
        {match.liceName && <span className="text-xs text-muted">{match.liceName}</span>}
        <StatusBadge semantic={matchStatusSemantic(crew.status)}>
          {statusLabel('match', crew.status, t)}
        </StatusBadge>
      </p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {roles.map((role) => (
          <BoutRole
            key={role.id}
            match={match}
            crew={crew}
            role={role}
            disabled={disabled}
            reload={reload}
          />
        ))}
      </div>
    </li>
  );
}

/** One role of one bout: the choice, and under it what the server says of it. */
function BoutRole({
  match,
  crew,
  role,
  disabled,
  reload,
}: Pick<BoutRowProps, 'match' | 'crew' | 'disabled' | 'reload'> & { role: Role }) {
  const { t } = useI18n();
  const { write, choice, choose } = useBoutChoice(match.id, role.id, reload);
  // The referee just chosen, until the server has settled.
  const held: RoleHolders = choice
    ? { value: choice.refereeId ?? '', names: [] }
    : holdersOfRole(crew, role.id);
  return (
    <div className="space-y-1">
      <span aria-hidden="true" className="block text-xs text-muted">
        {role.name}
      </span>
      <RoleRefereeSelect
        label={t('organizer.refereeBoard.boutRoleLabel', {
          role: role.name,
          bout: match.roundCode,
        })}
        held={held}
        options={role.offered}
        disabled={disabled}
        onPick={choose}
      />
      <RefereeWriteNotice write={write} />
    </div>
  );
}
