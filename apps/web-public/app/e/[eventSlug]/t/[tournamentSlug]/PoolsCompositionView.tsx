/**
 * Per-pool composition view for the public tournament page.
 *
 * Pools are grouped into start-time SECTIONS (pools sharing a start time sit
 * under one "DAY · TIME" header; unscheduled pools fall under a trailing
 * "Not scheduled" section). Each pool renders as a clickable card:
 *   - header: pool name + piste (lice) badge + fighter count + accent stripe
 *   - body: members (seed · fighter · club)
 *   - footer: referee slots (role · name · status), tinted by skill color
 * Clicking a card deep-links to the Pool Matches tab focused on that pool
 * (`#poolmatches/<poolId>`).
 *
 * Server component — fed by the SSR fetch on the tournament page.
 */

import {
  SkillBadge,
  TournamentColorDot,
  isOwnSide,
  refereeRowKey,
  tintTextClassFor,
  statusLabel,
} from '@myclash/ui';
import { createTranslator, type Locale } from '@myclash/i18n/runtime';
import type { PoolTier } from '@myclash/types/tournament-format';
import { poolNameWithTier } from '@/lib/pool-tier-name';
import { messages } from '@myclash/i18n/public';
import { localeToBcp47 } from '@myclash/time';
import type { SideSeat } from '@myclash/types/pool-standings';
import { groupPoolsByStart } from './pool-sections';
import { entrantCountLabel } from './tournament-data';
import { refereeRoleLabel } from '@/components/me/referee-role';

/**
 * One seat of a public Pool (`publicPoolMember`): a Fighter or a team. `sideId` keys it; a team's
 * seat has no Registration, so `registrationId` is null there and only marks the reader's own row.
 */
export interface PoolMember extends Pick<
  SideSeat,
  'sideId' | 'registrationId' | 'colour' | 'logoUrl'
> {
  fighterName: string;
  clubName: string | null;
  clubAbbreviation: string | null;
  seed: number | null;
}

export interface PoolReferee {
  /** A `referee_skills.id`: it keys the viewer's own row, and is never shown. */
  role: string | null;
  /** The skill's name, null when the skill is gone: worded by `refereeRoleLabel`. */
  roleLabel: string | null;
  displayName: string;
  status: string;
  /**
   * Color token of the role's referee_skill (e.g. 'red', 'amber',
   * 'slate'). Drives the SkillBadge tint on the public footer. The
   * backend resolves this from referee_skills.color and defaults to
   * 'slate' when no skill row is found.
   */
  skillColor: string;
}

interface Pool {
  id: string;
  name: string;
  /** Its pool round (S2 part 2): a later round with no seat yet is prepared, its names to come. */
  round?: number;
  /** Its level in a round with levels (S2 part 3); null or absent otherwise. */
  tier?: PoolTier | null;
  members: PoolMember[];
  referees: PoolReferee[];
  /** Piste (lice) + start time, derived from the pool's matches. */
  liceName: string | null;
  liceColorHex: string | null;
  startAt: string | null;
}

interface Props {
  pools: Pool[];
  /** Hex string used for the legacy vertical stripe on each card. */
  accentColor: string;
  /**
   * Tournament's brand color token (e.g. 'red', 'blue'). Drives the
   * pool name text colour via tintTextClassFor. Null falls back to
   * the existing slate-900 title.
   */
  colorToken?: string | null;
  /** Personal space: mark the viewer's own member row with a "YOU" chip. */
  highlightSideId?: string | null;
  /**
   * Personal space: pool ids to ring as "yours" — the pool you fight in and/or
   * referee. Undefined on the public page → no ring. Resolved client-side by
   * `buildSelfPoolHighlight`.
   */
  ringPoolIds?: string[];
  /**
   * Personal space: the `refereeRowKey`s flagging the viewer's own
   * referee footer rows (accent name + "YOU" chip). Undefined → no highlight.
   */
  refereeRowKeys?: string[];
  /**
   * Use the wider multi-column grid (up to 4 pools across on xl screens).
   * Opted into by the in-app `/me` tournament view, whose container widens to
   * `max-w-6xl` on desktop. The public `/e` page leaves this off and keeps the
   * original 1/2-column layout.
   */
  wide?: boolean;
  /**
   * Whether the Tournament's entrants are teams (`tournament.entrantKind === 'team'`): each card
   * counts teams, then. Never guessed from the seats: a Pool that seats nobody has none to read.
   */
  teams: boolean;
  /** Active UI locale — drives the section date/time + labels. */
  locale: Locale;
  /** The Event's own clock: this is drawn on the server, whose zone is nobody's. */
  timezone: string;
}

function statusDot(status: string): string {
  if (status === 'confirmed') return 'bg-success';
  if (status === 'pending') return 'bg-warning';
  return 'bg-muted';
}

// Day + time for the section header, in the active UI locale (24h times).
function formatDay(iso: string, locale: Locale, timeZone: string): string {
  return new Date(iso).toLocaleDateString(localeToBcp47(locale), {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function formatTime(iso: string, locale: Locale, timeZone: string): string {
  return new Date(iso).toLocaleTimeString(localeToBcp47(locale), {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function PoolsCompositionView({
  pools,
  accentColor,
  colorToken,
  highlightSideId,
  ringPoolIds,
  refereeRowKeys,
  wide = false,
  teams,
  locale,
  timezone,
}: Props) {
  const t = createTranslator(messages[locale]);
  const titleClass = colorToken ? tintTextClassFor(colorToken) : 'text-foreground';
  const ringIds = new Set(ringPoolIds ?? []);
  const refRowKeys = new Set(refereeRowKeys ?? []);
  // Two static class strings (kept whole so Tailwind's purge retains both).
  const gridClass = wide
    ? 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'
    : 'grid grid-cols-1 gap-4 lg:grid-cols-2';

  if (pools.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border bg-background p-6 text-center text-sm text-muted">
        {t('publicApp.tournament.pools.rostersPending')}
      </p>
    );
  }

  const sections = groupPoolsByStart(pools);

  return (
    <div className="flex flex-col gap-8">
      {sections.map((section) => (
        <section key={section.startAt ?? 'unscheduled'} className="flex flex-col gap-4">
          <header className="flex items-center gap-3">
            <h3 className={`text-xs font-semibold uppercase tracking-wider ${titleClass}`}>
              {section.startAt
                ? `${formatDay(section.startAt, locale, timezone)} · ${formatTime(section.startAt, locale, timezone)}`
                : t('publicApp.tournament.pools.notScheduled')}
            </h3>
            <span aria-hidden="true" className="h-px flex-1 bg-border" />
          </header>

          <div className={gridClass}>
            {section.pools.map((pool) => {
              const isMyPool = ringIds.has(pool.id);
              return (
                <a
                  key={pool.id}
                  id={`poollist-pool-${pool.id}`}
                  href={`#poolmatches/${pool.id}`}
                  aria-label={t('publicApp.tournament.pools.viewMatchesAria', { pool: pool.name })}
                  className={[
                    'relative block scroll-mt-28 overflow-hidden rounded-xl border bg-surface shadow-sm transition-shadow hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    isMyPool
                      ? 'border-accent ring-2 ring-accent'
                      : 'border-border hover:border-muted',
                  ].join(' ')}
                >
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-0 h-full w-1"
                    style={{ backgroundColor: accentColor }}
                  />
                  <header className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3 pl-5">
                    <h3 className={`font-display text-lg font-semibold sm:text-xl ${titleClass}`}>
                      {poolNameWithTier(pool.name, pool.tier, t)}
                    </h3>
                    <span className="flex items-center gap-3">
                      {pool.liceName && (
                        <span className="inline-flex items-center gap-1.5 text-xs text-foreground-secondary">
                          {pool.liceColorHex && (
                            <span
                              aria-hidden="true"
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: pool.liceColorHex }}
                            />
                          )}
                          {pool.liceName}
                        </span>
                      )}
                      <span className="whitespace-nowrap text-xs uppercase tracking-wider text-muted">
                        {entrantCountLabel(t, locale, pool.members.length, teams)}
                      </span>
                    </span>
                  </header>

                  <div className="px-4 py-3 pl-5">
                    {pool.members.length === 0 ? (
                      <p className="text-sm italic text-muted">
                        {(pool.round ?? 1) > 1
                          ? t('common.toBeDecided')
                          : t('publicApp.tournament.pools.noMembers')}
                      </p>
                    ) : (
                      <ul className="flex flex-col divide-y divide-border">
                        {pool.members.map((m) => {
                          const isYou = isOwnSide(m.sideId, highlightSideId);
                          return (
                            <li
                              key={m.sideId}
                              className={[
                                'flex items-center justify-between gap-3 py-1.5 text-sm',
                                isYou ? 'rounded bg-accent/5' : '',
                              ].join(' ')}
                            >
                              <span className="flex items-center gap-3 min-w-0">
                                <span
                                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-border font-mono text-xs text-foreground-secondary"
                                  aria-label={
                                    m.seed !== null
                                      ? t('publicApp.tournament.pools.seedAria', { seed: m.seed })
                                      : t('publicApp.tournament.pools.unseeded')
                                  }
                                >
                                  {m.seed ?? '—'}
                                </span>
                                {/* A team's colour chip by its name (call 6); a Fighter has none. */}
                                <TournamentColorDot color={m.colour} size="em" />
                                <span
                                  className={[
                                    'truncate font-medium',
                                    isYou ? 'text-accent' : 'text-foreground',
                                  ].join(' ')}
                                >
                                  {m.fighterName}
                                </span>
                                {isYou && (
                                  <span className="shrink-0 rounded bg-accent px-1 py-px text-[11px] font-bold uppercase leading-none text-accent-foreground">
                                    {t('publicApp.me.hub.youChip')}
                                  </span>
                                )}
                              </span>
                              {(m.clubAbbreviation ?? m.clubName) && (
                                <span className="min-w-0 shrink-[9999] truncate text-xs text-muted">
                                  {m.clubAbbreviation ?? m.clubName}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {pool.referees.length > 0 && (
                    <footer className="border-t border-border bg-background/60 px-4 py-3 pl-5">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
                        {t('publicApp.tournament.pools.referees')}
                      </p>
                      <ul className="flex flex-col gap-1.5">
                        {pool.referees.map((r, idx) => {
                          const isMe = refRowKeys.has(
                            refereeRowKey(pool.id, r.role, r.displayName),
                          );
                          return (
                            <li
                              key={`${pool.id}-ref-${idx}`}
                              className="flex items-center justify-between gap-3 text-sm"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <span
                                  aria-hidden="true"
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDot(r.status)}`}
                                />
                                <span className="sr-only">
                                  {statusLabel('refereeAssignment', r.status, t)}.
                                </span>
                                <span
                                  className={[
                                    'truncate',
                                    isMe ? 'font-bold text-accent' : 'text-foreground-secondary',
                                  ].join(' ')}
                                >
                                  {r.displayName}
                                </span>
                                {isMe && (
                                  <span className="shrink-0 rounded bg-accent px-1 py-px text-[11px] font-bold uppercase leading-none text-accent-foreground">
                                    {t('publicApp.me.hub.youChip')}
                                  </span>
                                )}
                              </span>
                              <SkillBadge
                                color={r.skillColor}
                                label={refereeRoleLabel(r.roleLabel, t)}
                              />
                            </li>
                          );
                        })}
                      </ul>
                    </footer>
                  )}
                </a>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
