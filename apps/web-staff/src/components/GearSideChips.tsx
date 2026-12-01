'use client';

import type { GearCheck, MatchGearSide } from '@myclash/types/match-gear';
import { useI18n } from '@myclash/next-i18n/client';

/** The chip a never-checked Person shows, and a team that names nobody yet. */
const MUTED_CHIP = 'border-border bg-background text-muted';
const CHIP = 'rounded-full border px-2 py-0.5 font-semibold';

/**
 * The gear chips of one side of the bout on the pad header.
 *
 * A Fighter's side is one chip with her side's name. A team side is one chip
 * per named member, Slot holders by Slot number then the Reserves, a Reserve
 * marked (rulings 1113, 1136); a team that names nobody yet is one muted chip.
 * A team whose roster the server could not read (`members: null`) shows
 * nothing: the pad's rule is no error shown, and the other side still answers. A side with no
 * `kind` (an API older than team sides) is a Fighter's.
 */
export function GearSideChips({ name, side }: { name: string; side: MatchGearSide }) {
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

  return (
    <span className="inline-flex flex-wrap items-center justify-center gap-1">
      {/* By place: the wire carries no id, and two members may share a name. */}
      {side.members.map((member, index) => (
        <GearChip
          key={index}
          name={member.reserve ? t('scoring.gear.reserveName', { name: member.name }) : member.name}
          check={member}
        />
      ))}
    </span>
  );
}

function GearChip({ name, check }: { name: string; check: GearCheck }) {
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

  return (
    <span className={`${CHIP} ${tone}`}>
      {name} · {label}
      {/* A conditional with no text is indistinguishable from a pass by the
          time it reaches the piste, which is why 0175 refuses to store one. */}
      {check.result === 'conditional' && check.reason ? ` — ${check.reason}` : ''}
    </span>
  );
}
