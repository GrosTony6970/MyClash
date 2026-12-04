'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { SkillBadge } from '@myclash/ui';
import { filterParticipants, type ParticipantLike } from './filter-participants';
import { tournamentPillClasses } from './tournament-pill-classes';
import { teamPagePath } from '../../t/[tournamentSlug]/team-link';
import { useI18n } from '@myclash/next-i18n/client';

interface Props {
  eventSlug: string;
  participants: ParticipantLike[];
}

export function ParticipantsList({ eventSlug, participants }: Props) {
  const { t: tr } = useI18n();
  const [query, setQuery] = useState('');
  const visible = useMemo(() => filterParticipants(participants, query), [participants, query]);

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-0 z-10 -mx-4 bg-background/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:mx-0 sm:rounded-md">
        <label htmlFor="participants-search" className="sr-only">
          {tr('publicApp.participants.searchLabel')}
        </label>
        <input
          id="participants-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr('publicApp.participants.searchPlaceholder')}
          className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 sm:max-w-md"
          aria-label={tr('publicApp.participants.searchAria')}
        />
      </div>

      {visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border bg-background p-6 text-center text-sm text-muted">
          {query.trim() === ''
            ? tr('publicApp.tournament.participants.emptyMain')
            : tr('publicApp.participants.noSearchMatch')}
        </p>
      ) : (
        <>
          {/* Mobile / narrow: stacked cards. */}
          <ul className="flex flex-col gap-2 md:hidden">
            {visible.map((p) => (
              <li
                key={p.globalPersonId}
                className="rounded-xl border border-border bg-surface p-4 shadow-sm"
              >
                {p.personId ? (
                  <Link
                    href={`/e/${eventSlug}/people/${p.personId}`}
                    className="text-base font-semibold text-foreground hover:text-accent"
                  >
                    {p.displayName}
                  </Link>
                ) : (
                  <span className="text-base font-semibold text-foreground">{p.displayName}</span>
                )}
                {(p.clubName || p.clubAbbrev) && (
                  <p className="mt-1 text-xs text-muted">
                    {p.clubAbbrev ? `${p.clubAbbrev} · ${p.clubName ?? ''}` : p.clubName}
                  </p>
                )}
                {(p.isReferee || p.isInstructor) && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {p.isReferee && (
                      <SkillBadge
                        color="violet"
                        label={tr('publicApp.participants.refereeColumn')}
                      />
                    )}
                    {p.isInstructor && (
                      <SkillBadge
                        color="amber"
                        label={tr('publicApp.participants.instructorColumn')}
                      />
                    )}
                  </div>
                )}
                {p.tournaments.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-1">
                    {p.tournaments.map((t) => (
                      <li key={t.id}>
                        <EntryPill eventSlug={eventSlug} entry={t} />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>

          {/* Desktop: proper table. */}
          <div className="hidden md:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs font-semibold uppercase tracking-wider text-muted">
                  <th scope="col" className="py-2 pr-4">
                    {tr('publicApp.tournament.participants.colName')}
                  </th>
                  <th scope="col" className="py-2 pr-4">
                    {tr('publicApp.tournament.participants.colClub')}
                  </th>
                  <th scope="col" className="py-2 pr-4">
                    {tr('publicApp.home.colTournaments')}
                  </th>
                  <th scope="col" className="py-2 pr-4">
                    {tr('publicApp.participants.refereeColumn')}
                  </th>
                  <th scope="col" className="py-2 pr-4">
                    {tr('publicApp.participants.instructorColumn')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => (
                  <tr key={p.globalPersonId} className="border-b border-border">
                    <th scope="row" className="py-3 pr-4 text-left">
                      {p.personId ? (
                        <Link
                          href={`/e/${eventSlug}/people/${p.personId}`}
                          className="font-semibold text-foreground hover:text-accent"
                        >
                          {p.displayName}
                        </Link>
                      ) : (
                        <span className="font-semibold text-foreground">{p.displayName}</span>
                      )}
                    </th>
                    <td className="py-3 pr-4 text-foreground-secondary">
                      {p.clubAbbrev && (
                        <span className="mr-1 rounded bg-border px-1.5 py-px font-mono text-[10px] text-foreground-secondary">
                          {p.clubAbbrev}
                        </span>
                      )}
                      {p.clubName ?? '—'}
                    </td>
                    <td className="py-3 pr-4">
                      {p.tournaments.length === 0 ? (
                        <span className="text-muted">—</span>
                      ) : (
                        <ul className="flex flex-wrap gap-1">
                          {p.tournaments.map((t) => (
                            <li key={t.id}>
                              <EntryPill eventSlug={eventSlug} entry={t} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      {p.isReferee && (
                        <SkillBadge
                          color="violet"
                          label={tr('publicApp.participants.refereeColumn')}
                        />
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      {p.isInstructor && (
                        <SkillBadge
                          color="amber"
                          label={tr('publicApp.participants.instructorColumn')}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="text-xs text-muted">
        {tr('publicApp.participants.countSummary', {
          visible: visible.length,
          total: participants.length,
        })}
      </p>
    </div>
  );
}

/**
 * One Tournament of a person's row, in both layouts: a link to the Tournament, or for a team
 * member "Team Open · Lyon" linking her team's page (ruling 1246).
 */
function EntryPill({
  eventSlug,
  entry,
}: {
  eventSlug: string;
  entry: ParticipantLike['tournaments'][number];
}) {
  const { t: tr } = useI18n();
  return (
    <Link
      href={
        entry.team
          ? teamPagePath(eventSlug, entry.slug, entry.team.slug)
          : `/e/${eventSlug}/t/${encodeURIComponent(entry.slug)}`
      }
      className={[
        'inline-block rounded-full border px-2 py-0.5 text-xs',
        tournamentPillClasses(entry),
      ].join(' ')}
    >
      {entry.team
        ? tr('publicApp.team.pill', { tournament: entry.name, team: entry.team.name })
        : entry.name}
      {entry.registrationState === 'waitlist' && (
        <span className="ml-1 text-[10px]">{tr('publicApp.participants.waitlistPill')}</span>
      )}
    </Link>
  );
}
