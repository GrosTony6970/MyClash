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

type Crew = NonNullable<AssignmentBoardPool['boutCrews']>[number];

/** A choice the server has not settled: it stays on the screen while the organiser confirms it. */
interface Choice {
  matchId: string;
  role: string;
  refereeId: string | null;
}

/** One choice sent to the bout door, then the board read again. */
function useBoutChoice(reload: () => Promise<void>) {
  const write = useRefereeWrite();
  const [choice, setChoice] = useState<Choice | null>(null);

  function choose(next: Choice) {
    setChoice(next);
    // Another choice may have been made since: only this one is put back.
    const settled = () => setChoice((now) => (now === next ? null : now));
    void putBoutRole(write, next.matchId, next.role, next.refereeId, (answer) => {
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
  const { write, choice, choose } = useBoutChoice(reload);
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
      <RefereeWriteNotice write={write} />
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {bouts.map(({ match, crew }) => (
          <BoutRow
            key={match.id}
            match={match}
            crew={crew}
            choice={choice?.matchId === match.id ? choice : null}
            fighters={`${nameOf(match.redRegistrationId)} – ${nameOf(match.blueRegistrationId)}`}
            roles={roles}
            disabled={isReadOnly || locked}
            onPick={(role, refereeId) => choose({ matchId: match.id, role, refereeId })}
          />
        ))}
      </ul>
    </>
  );
}

interface BoutRowProps {
  match: SwissAdminMatch;
  crew: Crew;
  choice: Choice | null;
  fighters: string;
  roles: readonly Role[];
  disabled: boolean;
  onPick: (role: string, refereeId: string | null) => void;
}

/** Who holds the role on the bout; the referee just chosen for it, until the server has settled. */
const heldBy = (role: string, crew: Crew, choice: Choice | null): RoleHolders =>
  choice?.role === role ? { value: choice.refereeId ?? '', names: [] } : holdersOfRole(crew, role);

function BoutRow({ match, crew, choice, fighters, roles, disabled, onPick }: BoutRowProps) {
  const { t } = useI18n();
  return (
    <li className="space-y-2 px-4 py-3 text-sm">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-xs text-muted">{match.roundCode}</span>
        <span className="font-medium text-foreground">{fighters}</span>
        {match.liceName && <span className="text-xs text-muted">{match.liceName}</span>}
        <StatusBadge semantic={matchStatusSemantic(crew.status)}>
          {statusLabel('match', crew.status, t)}
        </StatusBadge>
      </p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {roles.map((role) => (
          <div key={role.id}>
            <span aria-hidden="true" className="mb-1 block text-xs text-muted">
              {role.name}
            </span>
            <RoleRefereeSelect
              label={t('organizer.refereeBoard.boutRoleLabel', {
                role: role.name,
                bout: match.roundCode,
              })}
              held={heldBy(role.id, crew, choice)}
              options={role.offered}
              disabled={disabled}
              onPick={(refereeId) => onPick(role.id, refereeId)}
            />
          </div>
        ))}
      </div>
    </li>
  );
}
