'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { useI18n } from '@myclash/next-i18n/client';
import type { PoolTier } from '@myclash/types/tournament-format';
import { poolWithTier } from '@/lib/pool-round-label';
import {
  sideStyle,
  statusLabel,
  statusPillTone,
  matchStatusSemantic,
  StatusHelp,
  TournamentColorDot,
} from '@myclash/ui';
import { DEFAULT_SCORING_CONFIG, hasStartedStatus } from '@myclash/types';
import { boardOf } from '@myclash/types/screen-board';
import { parseSideColors, type SideColors } from './parse-side-colors';
import { mergeScores, type MatchScoreUpdate } from './match-scores-merge';
import { countPoolFighters, isTeamPool } from './count-pool-fighters';
import { poolBoutWinner } from './pool-bout-winner';
import { buildMatchScoringHref, STAFF_APP_PREFIX } from './build-scoring-href';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { saveBoutPiste } from '@/lib/save-bout-piste';
import { ReadFailed } from '@/components/ReadFailed';
import { refereeRoleName } from '@/lib/referee-role-name';
import { putBoutRole, useRefereeWrite } from '@/hooks/useRefereeWrite';
import { RoleRefereeSelect } from '@/components/RoleRefereeSelect';
import { holdersOfPoolRole, holdersOfRole, offeredFor } from '@/lib/role-holders';
import { RefereeWriteNotice } from '@/components/RefereeRefusalNotice';
import { matchVisible } from './match-filter';
import { MatchListFilterBar } from './MatchListFilterBar';
import { useMatchListFilters } from './useMatchListFilters';

const apiUrl = getPublicApiUrl();

// Pinned header cells. `border-collapse` (Tailwind preflight) makes the TABLE
// paint every border, so a `border-b` on a sticky row stays behind at its
// original position and scrolls away with the body. The inset shadow is drawn
// by the cell itself and travels with it — same trick as the sticky Actions
// column in the organiser Persons table. The fill has to live on the cells
// too: a pinned row group backed only at the <thead>/<tr> level lets match
// rows show through.
const APPLY_ROW_TH = 'bg-surface shadow-[inset_0_-1px_0_var(--color-border)]';
const HEAD_ROW_TH = 'bg-background shadow-[inset_0_-1px_0_var(--color-border)]';

interface RefereeAssignment {
  role: string;
  refereeId: string;
  refereeName: string;
}

interface MatchRow {
  id: string;
  pool_id: string;
  round_number: number;
  /** A side is a Registration or a team (0284): the other is null, and a team's name is in `red_name`. */
  red_registration_id: string | null;
  blue_registration_id: string | null;
  red_team_id: string | null;
  blue_team_id: string | null;
  /** A team's colour name (`TOURNAMENT_COLORS`); null for a Fighter. */
  red_team_color: string | null;
  blue_team_color: string | null;
  red_name: string;
  red_club_abbrev: string | null;
  blue_name: string;
  blue_club_abbrev: string | null;
  red_score: number | null;
  blue_score: number | null;
  /**
   * A duel bout's duels won, by the view's own names (0303), so a realtime row
   * (`{ ...m, ...incoming }`) refreshes them; `duels` comes from the bout's copy (B10b) and a raw
   * row never carries it.
   */
  red_round_wins: number;
  blue_round_wins: number;
  duels: boolean;
  /** The recorded winner — what the table bolds. Authoritative over the two
   *  scores, which a forfeit or an override can invert. */
  winner_registration_id: string | null;
  winner_team_id: string | null;
  status: string;
  lice_id: string | null;
  match_number_label: string | null;
  /** Canonical round code (e.g. `LSW-P1-M1`) built on the backend
   *  by `listPoolsWithMatches`. The scoreboard ships the same field via
   *  `getMatchSummary` — render it verbatim, do not re-format here. */
  roundCode: string;
  /** Per-role assignments from `referee_assignments` (scope_type='match').
   *  One entry per role the operator has assigned a referee to. The pool
   *  tab renders one column per configured role, falling back to
   *  "Unassigned" when no entry exists for that role. */
  referees: RefereeAssignment[];
}

interface RoleConfig {
  id: string;
  displayName: string;
}

interface PoolWithMatches {
  poolId: string;
  poolName: string;
  /** Its pool round (0313); none reads as round 1. */
  round?: number;
  /** Its level in a round with levels (S2 part 3); null or absent otherwise. */
  tier?: PoolTier | null;
  matches: MatchRow[];
}

interface Lice {
  id: string;
  name: string;
}

// Shape returned by GET /api/v1/events/:eventId/referees — mirrors
// EventRefereeRow in apps/api/src/modules/referees/qualifications.service.ts.
// Post-0063, personId is global_persons.id — the canonical key matching
// referee_qualifications.person_id, event_referees.person_id, and
// referee_assignments.person_id (the persist target on
// PUT /matches/:id/referee-role-assignments).
interface Referee {
  personId: string;
  displayName: string;
  clubLabel: string | null;
  /** Per-role qualifications. We rebuild the role-to-personId map locally
   *  to filter dropdown options per slot's role. */
  qualifications: Array<{ skillId: string; rating: number | null }>;
}

interface MatchesTabProps {
  tournamentId: string;
  poolPhaseId: string;
  /** The pool round shown (S2 part 2): the tab lists its Pools only. */
  round?: number;
  slug: string;
  eventId: string;
  /** An archived Event: the server refuses every piste and referee save of this tab. */
  isReadOnly: boolean;
}

export function MatchesTab({
  tournamentId,
  poolPhaseId,
  round = 1,
  slug,
  eventId,
  isReadOnly,
}: MatchesTabProps) {
  const { t } = useI18n();
  const router = useRouter();

  const [pools, setPools] = useState<PoolWithMatches[]>([]);
  const [poolsError, setPoolsError] = useState<string | null>(null);
  const [pisteError, setPisteError] = useState<string | null>(null);
  // One piste at a time: of two picks on their way, the first could land last.
  const [pisteSaving, setPisteSaving] = useState(false);
  const [sideColors, setSideColors] = useState<SideColors>({ red: 'red', blue: 'blue' });
  const [lices, setLices] = useState<Lice[]>([]);
  const [referees, setReferees] = useState<Referee[]>([]);
  const [roleConfig, setRoleConfig] = useState<RoleConfig[]>([]);
  const [crewChoice, setCrewChoice] = useState<boolean | null>(null);
  // The roles' read failed: the referee columns are hidden, and the tab says why.
  const [rolesUnread, setRolesUnread] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
  const filters = useMatchListFilters();
  // The two referee dropdowns ask the one checker (ADR-016): a refusal is shown, not reverted in silence.
  const refereeWrite = useRefereeWrite();

  // Use the scoreboard's exact side-colour palette so the fighter pills match
  // the configured tournament colours (and the live scoreboard) one-for-one.
  const sideConfig = { ...DEFAULT_SCORING_CONFIG, display: { sideColors } };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch lifecycle: loading flag toggled before the network call resolves
    setLoading(true);
    // The four beside the Pools are tolerant: the grid renders whatever landed, and each empty
    // picker below is its own visible answer. The Pools' own failure is said, over the last ones.
    void Promise.all([
      apiRequest<PoolWithMatches[]>(
        apiUrl,
        `/api/v1/tournaments/${tournamentId}/pools-with-matches`,
      ),
      apiRequest<unknown>(apiUrl, `/api/v1/tournaments/${tournamentId}`),
      apiRequest<Lice[]>(apiUrl, `/api/v1/events/${eventId}/lices`),
      // Post-0063: /events/:id/referees returns EventRefereeRow[] keyed
      // on global_persons.id, with qualifications embedded. The old
      // /persons?is_referee=true endpoint ignored the query param and
      // returned event-scoped persons.id values that no longer matched
      // the qualifications + referee_assignments identifier space.
      apiRequest<Referee[]>(apiUrl, `/api/v1/events/${eventId}/referees`),
      apiRequest<{ roles: RoleConfig[] }>(
        apiUrl,
        `/api/v1/tournaments/${tournamentId}/pool-match-role-config`,
      ),
    ]).then(([poolsRes, tournamentRes, licesRes, refereesRes, roleConfigRes]) => {
      if (poolsRes.ok) setPools(poolsRes.data.filter((pool) => (pool.round ?? 1) === round));
      setPoolsError(
        poolsRes.ok
          ? null
          : failureMessage(poolsRes, t, t('organizer.pools.matches.poolsLoadFailed')),
      );
      setSideColors(parseSideColors(tournamentRes.ok ? tournamentRes.data : null));
      setLices(licesRes.ok ? licesRes.data : []);
      setReferees(refereesRes.ok ? refereesRes.data : []);
      setRoleConfig(roleConfigRes.ok ? (roleConfigRes.data.roles ?? []) : []);
      setRolesUnread(!roleConfigRes.ok);
      setLoading(false);
    });
  }, [tournamentId, eventId, poolPhaseId, round, refreshKey, t]);

  // Surgical sync: pull (id, status, the scores, the round wins, the winner) only and
  // merge in place. Used by both the manual entry-point and the 30s
  // fallback poll. Object identity on unchanged rows lets React skip
  // the re-render → open <select> dropdowns stay open, no flicker.
  const syncScores = useCallback(async () => {
    // A blip leaves state untouched; the next poll cycle retries.
    const r = await apiRequest<MatchScoreUpdate[]>(
      apiUrl,
      `/api/v1/tournaments/${tournamentId}/match-scores`,
    );
    if (!r.ok) return;
    setPools((prev) => mergeScores(prev, r.data));
  }, [tournamentId]);

  useRealtimeWithFallback({
    channelName: `pool-matches-list-${tournamentId}`,
    table: 'matches',
    filter: `phase_id=eq.${poolPhaseId}`,
    event: '*',
    onEvent: (payload) => {
      const incoming = payload.new as MatchRow | null;
      if (!incoming) return;
      setPools((prev) =>
        prev.map((pool) => ({
          ...pool,
          matches: pool.matches.map((m) => (m.id === incoming.id ? { ...m, ...incoming } : m)),
        })),
      );
    },
    // Was: `refresh` (full refetch). The lighter path keeps the table
    // mounted; only changed rows re-render. The "Refresh" button at
    // the top of the tab still calls full `refresh` for an explicit
    // operator override.
    onFallbackPoll: () => void syncScores(),
    fallbackPollMs: 30_000,
  });

  /** Shows these bouts on the piste each is given; a bout not named keeps its own. */
  function showPistes(pisteOf: ReadonlyMap<string, string | null>) {
    setPools((prev) =>
      prev.map((pool) => ({
        ...pool,
        matches: pool.matches.map((m) =>
          pisteOf.has(m.id) ? { ...m, lice_id: pisteOf.get(m.id)! } : m,
        ),
      })),
    );
  }

  /** The new piste is shown at once. Refused: the words say why, and the bouts show the piste they had,
   *  then the server's own answer: the list read again can fail too. */
  async function savePiste(
    bouts: readonly MatchRow[],
    liceId: string | null,
    save: () => Promise<ApiFailure | null>,
  ) {
    setPisteError(null);
    showPistes(new Map(bouts.map((m) => [m.id, liceId])));
    setPisteSaving(true);
    const failure = await save();
    setPisteSaving(false);
    if (!failure) return;
    setPisteError(failureMessage(failure, t, t('admin.common.liceUpdateFailed')));
    showPistes(new Map(bouts.map((m) => [m.id, m.lice_id])));
    refresh();
  }

  async function updateMatchRoleAssignment(
    matchId: string,
    role: string,
    refereeId: string | null,
  ) {
    // Optimistic: rewrite the referees array for this match (replace
    // existing entry for `role`, or drop it when refereeId is null).
    setPools((prev) =>
      prev.map((pool) => ({
        ...pool,
        matches: pool.matches.map((m) => {
          if (m.id !== matchId) return m;
          const others = m.referees.filter((a) => a.role !== role);
          if (refereeId === null) return { ...m, referees: others };
          const ref = referees.find((r) => r.personId === refereeId);
          // The name as the server would send it: blank when none is known, never the id.
          const refName = ref?.displayName ?? '';
          return {
            ...m,
            referees: [...others, { role, refereeId, refereeName: refName }],
          };
        }),
      })),
    );
    await putBoutRole(refereeWrite, matchId, role, refereeId, (answer) => {
      if (!answer) refresh();
    });
  }

  // ── Pool-wide assignments ───────────────────────────────────────────────
  // The pool header strip lets the operator apply one Lice / one
  // referee-per-role to every match in the pool in a single click. We
  // optimistically rewrite the row state, then PUT; on failure we refetch.

  async function savePoolPiste(poolId: string, liceId: string | null): Promise<ApiFailure | null> {
    const r = await apiRequest(apiUrl, `/api/v1/pools/${poolId}/lice`, {
      method: 'PUT',
      body: { liceId },
    });
    return r.ok ? null : r;
  }

  async function applyPoolReferee(poolId: string, role: string, refereeId: string | null) {
    const ref = refereeId ? referees.find((r) => r.personId === refereeId) : null;
    const refName = ref?.displayName ?? '';
    setPools((prev) =>
      prev.map((pool) => {
        if (pool.poolId !== poolId) return pool;
        return {
          ...pool,
          matches: pool.matches.map((m) => {
            const others = m.referees.filter((a) => a.role !== role);
            return refereeId === null
              ? { ...m, referees: others }
              : { ...m, referees: [...others, { role, refereeId, refereeName: refName }] };
          }),
        };
      }),
    );
    // The bouts the referee fights in are left out (`skippedMatchIds`): the optimistic row lied.
    await refereeWrite.put<{ skippedMatchIds: string[] }>(
      `/api/v1/pools/${poolId}/referee-role-assignments`,
      { role, refereeId },
      (answer) => {
        const skipped = answer?.skippedMatchIds.length ?? 0;
        if (!answer || skipped > 0) refresh();
        return skipped > 0
          ? t('organizer.refereeBoard.skippedOwnBouts', { count: String(skipped) })
          : undefined;
      },
    );
  }

  const roleName = (role: RoleConfig) => role.displayName || refereeRoleName(role.id, t);
  const offered = (role: RoleConfig) =>
    offeredFor(role.id, referees, (r) => r.qualifications.map((q) => q.skillId));

  // The strip displays a value in its picker only when every match in
  // the pool shares the same assignment for that field — otherwise we
  // render `(mixed)` so the operator knows the field varies. Picking a
  // value still applies it to every match.
  function poolLiceCommonValue(pool: { matches: MatchRow[] }): string | 'mixed' {
    if (pool.matches.length === 0) return '';
    const first = pool.matches[0]?.lice_id ?? '';
    return pool.matches.every((m) => (m.lice_id ?? '') === first) ? first : 'mixed';
  }

  if (loading) {
    return <p className="text-sm text-muted">{t('common.loading')}</p>;
  }

  // Before the first bout the list is for the crews; from then on for the results, and the referee
  // pickers pushed those off a laptop's screen (UX U51). A search finds a referee's bouts too, so it
  // shows them. The organiser's own choice wins.
  const underWay = pools.some((pool) => pool.matches.some((m) => hasStartedStatus(m.status)));
  const crewShown = crewChoice ?? (!underWay || filters.query !== '');
  const crewColumns = crewShown ? roleConfig : [];

  return (
    <div className="space-y-6">
      <RefereeWriteNotice write={refereeWrite} />
      {pisteError && (
        <p role="alert" className="text-sm text-danger">
          {pisteError}
        </p>
      )}
      {rolesUnread && (
        <p role="status" className="text-sm text-warning">
          {t('organizer.pools.matches.refereeRolesUnread')}
        </p>
      )}
      <div className="flex items-center justify-end gap-3">
        <MatchListFilterBar {...filters} />
        {roleConfig.length > 0 && (
          <button
            type="button"
            aria-pressed={crewShown}
            onClick={() => setCrewChoice(!crewShown)}
            className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background"
          >
            {crewShown
              ? t('organizer.pools.matches.hideReferees')
              : t('organizer.pools.matches.showReferees')}
          </button>
        )}
        <button
          type="button"
          onClick={refresh}
          className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background"
        >
          {t('actions.refresh')}
        </button>
      </div>

      {poolsError && <ReadFailed message={poolsError} onRetry={refresh} />}
      {pools.length === 0 && !poolsError && (
        <p className="rounded-md border border-dashed border-border bg-background p-8 text-center text-sm text-muted">
          {t('organizer.pools.matches.noPools')}
        </p>
      )}

      {/*
        One pool per row, full width — the per-role referee columns
        (Déclarant / Assesseur / Table) make a 2-up grid overflow on the
        right at common laptop widths. Matches the Configure tab pattern.
      */}
      <div className="flex flex-col gap-4">
        {pools.map((pool) => {
          // The header counts the whole Pool; the table shows what the filter lets through.
          const done = pool.matches.filter((m) => m.status === 'completed').length;
          const total = pool.matches.length;
          const shown = pool.matches.filter((m) =>
            matchVisible(m, filters.query, filters.hideDone),
          );
          return (
            <section key={pool.poolId} className="rounded-lg border border-border bg-surface">
              <header className="border-b border-border px-4 py-3">
                <h3 className="font-display font-semibold text-lg sm:text-xl text-foreground">
                  {poolWithTier(pool.poolName, pool.tier, t)}
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  {t(
                    isTeamPool(pool.matches)
                      ? 'admin.orgPools.teamCount'
                      : 'admin.orgPools.fighterCount',
                    { count: countPoolFighters(pool.matches) },
                  )}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {t('organizer.pools.matches.summary', {
                    done: String(done),
                    total: String(total),
                  })}
                </p>
              </header>

              {pool.matches.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-muted">
                  {t('organizer.pools.matches.empty')}
                </p>
              ) : shown.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-muted">
                  {t('organizer.pools.matches.noneShown')}
                </p>
              ) : (
                // Height cap turns this wrapper into a real vertical scroll
                // container, which is what the sticky <thead> below resolves
                // against. It already scrolled horizontally, and `overflow-x`
                // alone promotes the other axis to `auto` — but with no cap it
                // never actually scrolls, so the header had nothing to pin to.
                // `max-h`, not `h`: short pools never grow a scrollbar.
                <div className="max-h-[70vh] overflow-auto">
                  <table className="w-full text-sm">
                    {/*
                      Pool-wide assignment row (top of <thead>) — one picker
                      per applicable column so each "Apply to all" control
                      sits directly above the column it bulk-applies to.
                      `(mixed)` is shown when the pool's matches already
                      have different values; picking resets them all.
                    */}
                    <thead className="sticky top-0 z-sticky bg-background text-left text-xs uppercase tracking-wide text-muted">
                      <tr className="bg-surface text-xs normal-case tracking-normal text-muted">
                        <th
                          colSpan={7}
                          className={`px-4 py-2 text-right font-semibold uppercase tracking-wide text-muted ${APPLY_ROW_TH}`}
                        >
                          {t('organizer.pools.matches.applyToAll')}
                        </th>
                        <th className={`w-32 px-4 py-2 ${APPLY_ROW_TH}`}>
                          <select
                            value={(() => {
                              const v = poolLiceCommonValue(pool);
                              return v === 'mixed' ? '__mixed__' : v;
                            })()}
                            onChange={(e) => {
                              const raw = e.target.value;
                              if (raw === '__mixed__') return;
                              void savePiste(pool.matches, raw || null, () =>
                                savePoolPiste(pool.poolId, raw || null),
                              );
                            }}
                            disabled={isReadOnly || pisteSaving}
                            className="w-full rounded-md border border-border bg-surface px-2 py-1 text-xs"
                          >
                            {poolLiceCommonValue(pool) === 'mixed' && (
                              <option value="__mixed__">
                                {t('organizer.pools.matches.mixed')}
                              </option>
                            )}
                            <option value="">{t('common.none')}</option>
                            {lices.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name}
                              </option>
                            ))}
                          </select>
                        </th>
                        {crewColumns.map((role) => (
                          <th key={role.id} className={`w-32 px-4 py-2 ${APPLY_ROW_TH}`}>
                            <RoleRefereeSelect
                              label={t('organizer.refereeBoard.poolRoleLabel', {
                                role: roleName(role),
                                pool: poolWithTier(pool.poolName, pool.tier, t),
                              })}
                              held={holdersOfPoolRole(pool.matches, role.id)}
                              options={offered(role)}
                              disabled={isReadOnly}
                              onPick={(refereeId) =>
                                void applyPoolReferee(pool.poolId, role.id, refereeId)
                              }
                            />
                          </th>
                        ))}
                      </tr>
                      <tr>
                        <th className={`w-16 px-4 py-2 ${HEAD_ROW_TH}`}>
                          {t('organizer.pools.matches.round')}
                        </th>
                        <th className={`px-4 py-2 ${HEAD_ROW_TH}`}>
                          {t('organizer.pools.matches.red')}
                        </th>
                        <th className={`w-12 px-2 py-2 text-center ${HEAD_ROW_TH}`}>
                          {t('organizer.pools.matches.scoreRed')}
                        </th>
                        <th className={`w-12 px-2 py-2 text-center ${HEAD_ROW_TH}`}>
                          {t('organizer.pools.matches.scoreBlue')}
                        </th>
                        <th className={`px-4 py-2 ${HEAD_ROW_TH}`}>
                          {t('organizer.pools.matches.blue')}
                        </th>
                        <th className={`w-32 px-4 py-2 ${HEAD_ROW_TH}`}>
                          {t('organizer.pools.matches.status')}
                        </th>
                        <th className={`w-20 px-4 py-2 ${HEAD_ROW_TH}`} />
                        <th className={`w-32 px-4 py-2 ${HEAD_ROW_TH}`}>
                          {t('organizer.pools.matches.lice')}
                        </th>
                        {/* One column per resolved referee role — system or
                            custom — coming from the tournament's staffing
                            config. Each cell renders a dropdown of
                            referees QUALIFIED for that role. */}
                        {crewColumns.map((role) => (
                          <th key={role.id} className={`w-32 px-4 py-2 ${HEAD_ROW_TH}`}>
                            {roleName(role)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((m) => {
                        // The row opens the bout's page, where a hit is voided or
                        // a result corrected; the pad has its own button (UX
                        // U11). The pad needs no lice: its /matches/:matchId
                        // route renders the same UI without one.
                        // Same-origin proxy at `/scoring/*` (Traefik) serves
                        // the scoring PWA. The bundle reads its apiUrl as ''
                        // in browsers, so all fetches resolve to
                        // admin.myclash.fr/api/v1/* — same origin, admin
                        // session cookie, no dev-cert prompt. The
                        // `externalDisplay` query carries the read-only
                        // admin scoreboard URL so the operator can throw
                        // the projection on a second monitor in one click.
                        const scoringHref = buildMatchScoringHref(
                          STAFF_APP_PREFIX,
                          m.id,
                          typeof window !== 'undefined' ? window.location.href : null,
                          `/display/${m.id}`,
                        );
                        const openBout = () =>
                          router.push(`/org/${slug}/events/${eventId}/matches/${m.id}`);
                        // Winner-bold rule: the RECORDED winner, never the
                        // higher score. A forfeit or a `referee_decision`
                        // override can award the bout to the fighter behind on
                        // points, and this table bolded the other name.
                        const isCompleted = m.status === 'completed';
                        // A list, not a live surface: a duel bout prints its duels won (call 37).
                        const { red: redScore, blue: blueScore } = boardOf({
                          redScore: m.red_score ?? 0,
                          blueScore: m.blue_score ?? 0,
                          redRoundWins: m.red_round_wins,
                          blueRoundWins: m.blue_round_wins,
                          duels: m.duels,
                        });
                        const winnerSide = poolBoutWinner(m);
                        const isRedWinner = winnerSide === 'red';
                        const isBlueWinner = winnerSide === 'blue';
                        return (
                          <tr
                            key={m.id}
                            role="link"
                            tabIndex={0}
                            aria-label={t('organizer.pool.match.openBout', { bout: m.roundCode })}
                            onClick={openBout}
                            onKeyDown={(e) => {
                              // A key pressed on a picker or a button of the row is its own.
                              if (e.target !== e.currentTarget) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openBout();
                              }
                            }}
                            className={[
                              'border-b border-border last:border-0 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-accent',
                              'cursor-pointer hover:bg-background',
                              // Done rows recede; not-done rows stay
                              // vivid white so they pull the operator's
                              // attention.
                              isCompleted
                                ? 'bg-background text-foreground-secondary'
                                : 'bg-surface',
                            ].join(' ')}
                          >
                            <td className="whitespace-nowrap px-4 py-2 font-mono text-xs text-muted">
                              {m.roundCode}
                            </td>
                            <td className="px-4 py-2">
                              <span className="flex items-center gap-2">
                                <span
                                  className="h-6 w-1 rounded"
                                  style={{ backgroundColor: sideStyle(sideConfig, 'red').border }}
                                  aria-hidden="true"
                                />
                                <TournamentColorDot color={m.red_team_color} />
                                <span
                                  className={
                                    isRedWinner
                                      ? 'font-bold text-foreground'
                                      : 'font-medium text-foreground'
                                  }
                                >
                                  {m.red_name}
                                </span>
                                {m.red_club_abbrev && (
                                  <span className="rounded bg-border px-1.5 py-0.5 text-xs text-foreground-secondary">
                                    {m.red_club_abbrev}
                                  </span>
                                )}
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-2 py-2 text-center font-mono text-sm">
                              {isCompleted ? (
                                <span
                                  className={
                                    isRedWinner
                                      ? 'font-bold text-foreground'
                                      : 'text-foreground-secondary'
                                  }
                                >
                                  {redScore}
                                </span>
                              ) : (
                                <span className="text-muted">-</span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-2 py-2 text-center font-mono text-sm">
                              {isCompleted ? (
                                <span
                                  className={
                                    isBlueWinner
                                      ? 'font-bold text-foreground'
                                      : 'text-foreground-secondary'
                                  }
                                >
                                  {blueScore}
                                </span>
                              ) : (
                                <span className="text-muted">-</span>
                              )}
                            </td>
                            <td className="px-4 py-2">
                              <span className="flex items-center gap-2">
                                <span
                                  className="h-6 w-1 rounded"
                                  style={{ backgroundColor: sideStyle(sideConfig, 'blue').border }}
                                  aria-hidden="true"
                                />
                                <TournamentColorDot color={m.blue_team_color} />
                                <span
                                  className={
                                    isBlueWinner
                                      ? 'font-bold text-foreground'
                                      : 'font-medium text-foreground'
                                  }
                                >
                                  {m.blue_name}
                                </span>
                                {m.blue_club_abbrev && (
                                  <span className="rounded bg-border px-1.5 py-0.5 text-xs text-foreground-secondary">
                                    {m.blue_club_abbrev}
                                  </span>
                                )}
                              </span>
                            </td>
                            <td className="px-4 py-2">
                              <StatusPill status={m.status} />
                            </td>
                            <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                              <a
                                href={scoringHref ?? undefined}
                                title={t('organizer.pool.match.openScoreboard')}
                                className="inline-block rounded-md border border-border px-2.5 py-1 text-xs font-semibold text-foreground-secondary hover:bg-border"
                              >
                                {t('organizer.pool.match.score')}
                              </a>
                            </td>
                            <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                              <select
                                value={m.lice_id ?? ''}
                                onChange={(e) => {
                                  const piste = e.target.value || null;
                                  void savePiste([m], piste, () =>
                                    saveBoutPiste(eventId, m.id, piste),
                                  );
                                }}
                                disabled={isReadOnly || pisteSaving}
                                className="w-full rounded-md border border-border bg-surface px-2 py-1 text-xs"
                              >
                                <option value="">{t('common.none')}</option>
                                {lices.map((l) => (
                                  <option key={l.id} value={l.id}>
                                    {l.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            {crewColumns.map((role) => (
                              <td
                                key={role.id}
                                className="px-4 py-2"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <RoleRefereeSelect
                                  label={t('organizer.refereeBoard.boutRoleLabel', {
                                    role: roleName(role),
                                    bout: m.roundCode,
                                  })}
                                  held={holdersOfRole(m, role.id)}
                                  options={offered(role)}
                                  disabled={isReadOnly}
                                  onPick={(refereeId) =>
                                    void updateMatchRoleAssignment(m.id, role.id, refereeId)
                                  }
                                />
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  // Locale-aware `t` for the help popover specifically. The module-level `t`
  // this file imports elsewhere is bound to EN, so a new user-facing string
  // routed through it would never translate.
  const { t: translate } = useI18n();
  const tone = statusPillTone(matchStatusSemantic(status), 'light');
  return (
    <span className="inline-flex items-center">
      <span
        className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${
          tone.className
        }${tone.pulse ? ' motion-safe:animate-pulse' : ''}`}
      >
        {statusLabel('match', status, translate)}
      </span>
      <StatusHelp domain="match" status={status} t={translate} />
    </span>
  );
}
