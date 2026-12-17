'use client';

import { TeamChip } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import type { BoutTeamAnswer } from '@myclash/types/lineups';
import { matchWeaponsOf, type SeatWeapons } from '@myclash/types/seat-weapons';
import type { MatchSummary } from './match-row';

/**
 * The weapon each Fighter holds in this bout (the Armoury, D17, ruling 1418): under each team, one
 * line per number that holds a weapon, "1 · Anna Martin · Longsword", or "Number 3 · Sabre" when
 * the summary names no one at that number. Read from the summary only (page load, reconnect): no
 * channel of its own. Nothing without Match weapons, when they could not be read ('unknown'), or
 * from the weapon per seat alone: the public page shows the bout's own weapons only.
 */
export function MatchWeaponsLines({ summary }: { summary: MatchSummary }) {
  const { t } = useI18n();
  const weapons = matchWeaponsOf(summary.matchWeapons);
  if (!weapons) return null;
  const sides = [
    { side: 'red', name: summary.redName, colour: summary.redColour, team: summary.redTeam },
    { side: 'blue', name: summary.blueName, colour: summary.blueColour, team: summary.blueTeam },
  ] as const;

  /** The line of number `n`: her name when the summary names who holds it. */
  const lineOf = (team: BoutTeamAnswer | undefined, n: number, weapon: string) => {
    const holder = typeof team === 'object' && team !== null ? holderName(team.members, n) : null;
    return holder
      ? t('publicApp.team.matchWeapons.named', { number: n, name: holder, weapon })
      : t('publicApp.team.matchWeapons.number', { number: n, weapon });
  };

  return (
    <section className="mt-4 rounded-xl border border-border bg-surface p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">
        {t('publicApp.team.matchWeapons.title')}
      </h2>
      <div className="grid grid-cols-2 gap-4">
        {sides.map(({ side, name, colour, team }) => {
          const held = numbered(weapons[side]);
          if (held.length === 0) return <div key={side} />;
          return (
            <div key={side} data-testid={`match-weapons-${side}`} className="min-w-0">
              <p className="mb-1 text-sm font-semibold break-words text-foreground">
                <TeamChip colour={colour} />
                {name}
              </p>
              {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops the role of a list with no markers */}
              <ol role="list" className="list-none text-sm break-words text-foreground">
                {held.map(({ n, weapon }) => (
                  <li key={n}>{lineOf(team, n, weapon)}</li>
                ))}
              </ol>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The numbers of a side that hold a weapon, from 1. */
function numbered(list: SeatWeapons): { n: number; weapon: string }[] {
  return list.flatMap((weapon, at) => (weapon ? [{ n: at + 1, weapon }] : []));
}

/** The name of whoever holds Slot number `n`; null for none or no name. */
function holderName(members: readonly { position: number | null; name: string }[], n: number) {
  return members.find((member) => member.position === n)?.name.trim() || null;
}
