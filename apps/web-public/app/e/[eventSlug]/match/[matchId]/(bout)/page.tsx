import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { apiRequest } from '@myclash/api-client';
import { isOwnSitePath } from '@myclash/types';
import type { LineupRow } from '@myclash/types/lineups';
import type { BoutScorers } from '@myclash/types/public-team';
import type { HeadToHead } from '@myclash/types/head-to-head';
import { getServerApiUrl } from '@/lib/api-url';
import { backLabelKey, boutPagePath } from '@/lib/bout-page';
import { boutHeadToHeadPath, readHeadToHead } from '@/lib/head-to-head';
import { loginCookieHeader } from '@/lib/login-cookie';
import { boutTitle } from '@/lib/page-title';
import { getServerT } from '@myclash/next-i18n/server';
import { cache } from 'react';
import { pairOf } from '../head-to-head-read';
import { MatchLiveView } from '../match-live-view';
import {
  mapMatchRow,
  type ExchangeRow,
  type MatchPenaltyRow,
  type MatchProtest,
  type MatchScoreCorrection,
  type MatchRow,
  type MatchSummary,
} from '../match-row';
import { hasScorers, readTeamScorers } from '../who-scored-read';

const API_URL = getServerApiUrl();

/**
 * The viewer's login, sent on every read below: a bout of a draft Event or of an
 * unpublished Tournament answers like an unknown one without it, so its club's
 * members would get a 404 page (rulings 81-83).
 */
type LoginHeaders = Record<string, string>;

async function fetchMatch(matchId: string, login: LoginHeaders): Promise<MatchRow | null> {
  const res = await fetch(`${API_URL}/api/v1/matches/${matchId}`, {
    next: { revalidate: 0 }, // always fresh — scores change constantly during an event
    headers: login,
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to fetch match: ${res.status}`);
  // `/matches/:id` returns the raw snake_case row — normalise to MatchRow.
  return mapMatchRow((await res.json()) as Record<string, unknown>);
}

async function fetchSummary(matchId: string, login: LoginHeaders): Promise<MatchSummary> {
  const res = await fetch(`${API_URL}/api/v1/matches/${matchId}/summary`, {
    next: { revalidate: 0 },
    headers: login,
  });
  if (!res.ok) {
    return {
      roundCode: '',
      matchLabel: '',
      redName: '',
      blueName: '',
      redClub: null,
      blueClub: null,
      eventTimezone: 'Europe/Paris',
      referees: [],
      bestOf: 1,
      phaseType: null,
      // Null, not a default: the consumers already fall back, and inventing a
      // point cap here would have the flow chart draw a ceiling nobody set.
      matchFormat: null,
      scoringConfig: null,
      redColour: null,
      blueColour: null,
      redLogoUrl: null,
      blueLogoUrl: null,
    };
  }
  return (await res.json()) as MatchSummary;
}

/** The hits, and the cards below: null when they could not be read, never "no exchanges". */
async function fetchExchanges(matchId: string, login: LoginHeaders): Promise<ExchangeRow[] | null> {
  const res = await fetch(`${API_URL}/api/v1/matches/${matchId}/exchanges`, {
    next: { revalidate: 0 },
    headers: login,
  });
  if (!res.ok) return null;
  return (await res.json()) as ExchangeRow[];
}

async function fetchPenalties(
  matchId: string,
  login: LoginHeaders,
): Promise<MatchPenaltyRow[] | null> {
  const res = await fetch(`${API_URL}/api/v1/matches/${matchId}/penalties`, {
    next: { revalidate: 0 },
    headers: login,
  });
  if (!res.ok) return null;
  return (await res.json()) as MatchPenaltyRow[];
}

/** The score corrections: the line does not end on the score without them. Null: not read. */
async function fetchCorrections(
  matchId: string,
  login: LoginHeaders,
): Promise<MatchScoreCorrection[] | null> {
  const result = await apiRequest<MatchScoreCorrection[]>(
    API_URL,
    `/api/v1/matches/${matchId}/score-corrections`,
    { next: { revalidate: 0 }, headers: login },
  );
  return result.ok ? result.data : null;
}

async function fetchProtests(matchId: string, login: LoginHeaders): Promise<MatchProtest[]> {
  const result = await apiRequest<MatchProtest[]>(API_URL, `/api/v1/matches/${matchId}/protests`, {
    next: { revalidate: 0 },
    headers: login,
  });
  return result.ok ? result.data : [];
}

/**
 * Who is on the piste: a team bout's line-ups. A Fighter's bout and a hidden bout read `[]`.
 * The page reads it on every bout, a Fighter's too, in parallel with the other reads: it does
 * not know the bout is a team bout until the bout's own read answers, and waiting for that answer
 * would add a round trip. The cost is one more server read against the public read limit.
 */
async function fetchLineups(matchId: string, login: LoginHeaders): Promise<LineupRow[]> {
  const result = await apiRequest<LineupRow[]>(API_URL, `/api/v1/matches/${matchId}/lineups`, {
    next: { revalidate: 0 },
    headers: login,
  });
  return result.ok ? result.data : [];
}

/**
 * "Who scored", for a bout completed between two teams only (slice 4 plan, A8; call 15): read as
 * soon as the bout's own read answers, beside the other reads. Null otherwise, and on a failed read.
 */
async function fetchScorers(
  matchId: string,
  match: MatchRow | null,
  login: LoginHeaders,
): Promise<BoutScorers | null> {
  if (!match || !hasScorers(match)) return null;
  return readTeamScorers(API_URL, matchId, { next: { revalidate: 0 }, headers: login });
}

/** The longest the page waits for the block below its bout: a slow answer must not hold the score. */
const HEAD_TO_HEAD_WAIT_MS = 3_000;

/**
 * The bouts between its two fighters (rulings 1740, 1741). Read after the bout's own read, never
 * beside it: a bout that ends between the two would show "completed" over a count without it, and a
 * page of a completed bout opens no live channel that would put it right. An answer that takes too
 * long is a failed read: the page is drawn without the block.
 */
async function fetchHeadToHead(
  matchId: string,
  match: MatchRow | null,
  login: LoginHeaders,
): Promise<HeadToHead | null> {
  if (!match || pairOf(match) === null) return null;
  return readHeadToHead(API_URL, boutHeadToHeadPath(matchId), {
    next: { revalidate: 0 },
    headers: login,
    signal: AbortSignal.timeout(HEAD_TO_HEAD_WAIT_MS),
  });
}

/**
 * The bout and its summary, read ONCE per request: the page and its title both
 * ask (`cache`), with the viewer's login.
 */
const readBout = cache(async (matchId: string) => {
  const login = loginCookieHeader(await cookies());
  return Promise.all([fetchMatch(matchId, login), fetchSummary(matchId, login)]);
});

interface Props {
  params: Promise<{ eventSlug: string; matchId: string }>;
  searchParams: Promise<{ return?: string }>;
}

export default async function MatchPage({ params, searchParams }: Props) {
  const { eventSlug, matchId } = await params;
  const { return: returnParam } = await searchParams;

  const login = loginCookieHeader(await cookies());
  const bout = readBout(matchId);
  const [[match, summary], exchanges, penalties, corrections, protests, ...rest] =
    await Promise.all([
      bout,
      fetchExchanges(matchId, login),
      fetchPenalties(matchId, login),
      fetchCorrections(matchId, login),
      fetchProtests(matchId, login),
      fetchLineups(matchId, login),
      bout.then(([row]) => fetchScorers(matchId, row, login)),
      bout.then(([row]) => fetchHeadToHead(matchId, row, login)),
    ]);
  const [lineups, scorers, headToHead] = rest;

  if (!match) notFound();

  // Back leads to the pool-matches list when we arrived with a valid `return`,
  // otherwise to the event home so the affordance always renders. `return` is
  // an address this page was GIVEN: only a path of our own site is kept.
  const validReturn = isOwnSitePath(returnParam) ? returnParam : null;
  const backHref = validReturn ?? `/e/${eventSlug}/home`;

  return (
    <MatchLiveView
      matchId={matchId}
      eventSlug={eventSlug}
      initialMatch={match}
      initialScorers={scorers}
      initialSummary={summary}
      initialExchanges={exchanges}
      initialPenalties={penalties}
      initialCorrections={corrections}
      initialProtests={protests}
      initialLineups={lineups}
      initialHeadToHead={headToHead}
      backHref={backHref}
      backLabelKey={backLabelKey(validReturn, eventSlug)}
      sharePath={boutPagePath(eventSlug, matchId)}
    />
  );
}

/** The tab names the two fighters (quick win F15); the Event's layout adds the Event. */
export async function generateMetadata({ params }: Props) {
  const { matchId } = await params;
  const [, summary] = await readBout(matchId);
  const t = await getServerT();
  return { title: boutTitle(summary, t) };
}
