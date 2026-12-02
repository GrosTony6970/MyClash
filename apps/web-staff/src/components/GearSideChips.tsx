'use client';

import { onPisteOf, type OnPiste } from '@myclash/types/lineups';
import type { GearCheck, MatchGearSide } from '@myclash/types/match-gear';
import { useI18n } from '@myclash/next-i18n/client';
import type { UnionRow } from '../offline/kept-lineups';
import type { MatchInfo } from './MatchView';

/** The chip a never-checked Person shows, and a team that names nobody yet. */
const MUTED_CHIP = 'border-border bg-background text-muted';
const CHIP = 'rounded-full border px-2 py-0.5 font-semibold';

/**
 * Who is on for each side, for the gear line (ruling 1185): from the bout's one line-up read
 * (`useLineups`, handed down by the screen; never a read of its own). Only the team ids and the
 * rows count, never the bout's members: a side still `'unknown'` keeps its mark.
 */
export const onPisteOfSides = (
  teams: Pick<MatchInfo, 'redTeamId' | 'blueTeamId'>,
  rows: readonly UnionRow[],
): { red: OnPiste | null; blue: OnPiste | null } => ({
  red: teams.redTeamId ? onPisteOf(rows, teams.redTeamId) : null,
  blue: teams.blueTeamId ? onPisteOf(rows, teams.blueTeamId) : null,
});

/**
 * The gear chips of one side of the bout on the pad header.
 *
 * A Fighter's side is one chip with her side's name. A team side is one chip
 * per named member, Slot holders by Slot number then the Reserves, a Reserve
 * marked (rulings 1113, 1136); a team that names nobody yet is one muted chip.
 * A team whose roster the server could not read (`members: null`) shows
 * nothing: the pad's rule is no error shown, and the other side still answers. A side with no
 * `kind` (an API older than team sides) is a Fighter's.
 *
 * The member on the piste (`onPiste`, the side's row) is marked, and every member stays listed
 * (ruling 1185). An empty seat on the piste names no member: nobody is marked.
 */
export function GearSideChips({
  name,
  side,
  onPiste,
}: {
  name: string;
  side: MatchGearSide;
  onPiste: OnPiste | null;
}) {
  const { t } = useI18n();
  if (side.kind !== 'team') return <GearChip name={name} check={side} />;
  if (side.members === null) return null;
  if (side.members.length === 0) {
    return (
      <span className={`${CHIP} ${MUTED_CHIP}`}>
        {t('scoring.gear.noNamesYet', { team: name })}
      </span>
    );
  }

  // Null with nobody on, never undefined: an API older than 2a sends members with no row id, and
  // they must not match "no line-up". An empty seat on the piste names no row: nobody is marked.
  const onId = onPiste?.teamSlotId ?? null;
  return (
    <span className="inline-flex flex-wrap items-center justify-center gap-1">
      {/* By the member's row: two members may share a name. */}
      {side.members.map((member) => (
        <GearChip
          key={member.teamSlotId}
          name={member.reserve ? t('scoring.gear.reserveName', { name: member.name }) : member.name}
          check={member}
          onPiste={member.teamSlotId === onId}
        />
      ))}
    </span>
  );
}

function GearChip({
  name,
  check,
  onPiste = false,
}: {
  name: string;
  check: GearCheck;
  onPiste?: boolean;
}) {
  const { t } = useI18n();
  const tone =
    check.result === 'fail'
      ? 'border-danger/40 bg-danger/10 text-danger'
      : check.result === 'conditional'
        ? 'border-warning/40 bg-warning/10 text-warning'
        : check.result === 'pass'
          ? 'border-success/40 bg-success/10 text-success'
          : MUTED_CHIP;
  const label =
    check.result === 'fail'
      ? t('scoring.gear.resultFail')
      : check.result === 'conditional'
        ? t('scoring.gear.resultConditional')
        : check.result === 'pass'
          ? t('scoring.gear.resultPass')
          : t('scoring.gear.notChecked');

  // The mark keeps the chip's own colour, which says the gear result: a ring and an arrow.
  return (
    <span className={onPiste ? `${CHIP} ${tone} ring-2 ring-strong` : `${CHIP} ${tone}`}>
      {onPiste && (
        <>
          <span aria-hidden="true">▸ </span>
          <span className="sr-only">{t('pad.gear.onPiste')} </span>
        </>
      )}
      {name} · {label}
      {/* A conditional with no text is indistinguishable from a pass by the
          time it reaches the piste, which is why 0175 refuses to store one. */}
      {check.result === 'conditional' && check.reason ? ` — ${check.reason}` : ''}
    </span>
  );
}
