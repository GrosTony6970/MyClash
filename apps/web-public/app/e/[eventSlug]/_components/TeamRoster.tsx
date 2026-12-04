import Link from 'next/link';
import type { PublicTeamMember } from '@myclash/types/public-team';
import type { Translator } from '@myclash/ui';
import { onPisteLabel } from '@myclash/ui/on-piste';

/**
 * A team's live roster (slice 4 plan, call 8; ruling 1246), the one drawing of it: on the team's
 * page and in the Tournament's Teams tab. Each Slot by its number, an empty one as "Fighter 3"
 * (`onPisteLabel`'s words), then the Reserves, the captain marked. A member who left the team is
 * not here. It takes the translator as a prop and imports nothing server-only.
 */

/** A member; on the team's page, with the address of her public fighter page when it answers. */
export type RosterMember = PublicTeamMember & { fighterSlug?: string | null };

export function TeamRoster({
  size,
  members,
  t,
}: {
  size: number;
  members: readonly RosterMember[];
  t: Translator;
}) {
  const holders = new Map(
    members.flatMap((member) =>
      member.position === null ? [] : [[member.position, member] as const],
    ),
  );
  const numbers = Array.from(
    { length: Math.max(size, ...members.map((member) => member.position ?? 0)) },
    (_, index) => index + 1,
  );
  const reserves = members.filter((member) => member.position === null);
  return (
    <ul className="flex flex-col divide-y divide-border text-sm">
      {numbers.map((position) => {
        const member = holders.get(position);
        return (
          <li key={`slot-${position}`} className="flex items-center gap-3 py-2">
            <span className="w-8 shrink-0 tabular-nums text-muted">{position}</span>
            {member ? (
              <MemberName member={member} t={t} />
            ) : (
              <span className="text-muted">
                {onPisteLabel({ name: null, position, removed: false, teamSlotId: null }, t)}
              </span>
            )}
          </li>
        );
      })}
      {reserves.map((member, index) => (
        <li key={`reserve-${index}`} className="flex items-center gap-3 py-2">
          <span className="w-auto shrink-0 text-xs font-semibold uppercase tracking-wider text-muted">
            {t('publicApp.team.reserve')}
          </span>
          <MemberName member={member} t={t} />
        </li>
      ))}
    </ul>
  );
}

/** The name, linked only where the person's public fighter page answers (call 19). */
function MemberName({ member, t }: { member: RosterMember; t: Translator }) {
  return (
    <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
      {member.fighterSlug ? (
        <Link href={`/fighters/${member.fighterSlug}`} className="truncate hover:underline">
          {member.name}
        </Link>
      ) : (
        <span className="truncate">{member.name}</span>
      )}
      {member.captain && (
        <span className="shrink-0 rounded-full border border-border bg-background px-2 py-0.5 text-xs font-semibold text-foreground-secondary">
          {t('publicApp.team.captain')}
        </span>
      )}
    </span>
  );
}
