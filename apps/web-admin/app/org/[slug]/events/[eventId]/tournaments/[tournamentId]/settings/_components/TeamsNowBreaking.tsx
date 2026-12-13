'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '@myclash/api-client';
import type { TeamWire } from '@myclash/types/team-view';
import { getPublicApiUrl } from '@/lib/api-url';
import {
  TEAM_LIST_UNREAD,
  teamRulesLineNeedsTeams,
  teamRulesLineOf,
  type TeamRulesLine,
} from '../../../../teams/breaking-teams';

const apiUrl = getPublicApiUrl();

/**
 * After a taken save: the Tournament read again. A failed read is "not checked", never silence
 * (Call 22); an individual Tournament says nothing. Then `teamRulesLineOf` decides, the Teams
 * list read again only when it needs it: no rule, or rules that cannot be read, read no team
 * (Call 17).
 */
async function breakingAfterSave(tournamentId: string): Promise<TeamRulesLine> {
  const read = await apiRequest<{ entrant_kind?: unknown; team_rules?: unknown }>(
    apiUrl,
    `/api/v1/tournaments/${tournamentId}`,
  );
  if (!read.ok) return 'notChecked';
  if (read.data.entrant_kind !== 'team') return null;
  const rules = read.data.team_rules;
  if (!teamRulesLineNeedsTeams(rules)) return teamRulesLineOf(rules, TEAM_LIST_UNREAD);
  const teams = await apiRequest<TeamWire[]>(apiUrl, `/api/v1/tournaments/${tournamentId}/teams`);
  return teamRulesLineOf(
    rules,
    teams.ok
      ? { loaded: true, loadFailure: null, teams: teams.data }
      : { loaded: false, loadFailure: teams, teams: [] },
  );
}

/**
 * The one owner of "which teams now break" in the settings (slice 7a T9, Calls 22 and 35): every
 * taken save that can move a verdict bumps `savedAt` (Tournament: the weapon and the default size;
 * Match format: the duel count; the audited rules write; Team rules), and the line reads the
 * teams again. Nothing before the first save.
 *
 * `kind` is the page header's: an individual Tournament reads nothing and shows nothing (the
 * anti-goal: no extra read on its saves). Null (not read yet) or `team` reads, and the Tournament
 * read then says the kind of now.
 *
 * THE RACE, named: two saves close together read twice; an answer that lands after a newer
 * save's read began, or after the kind turned individual, is dropped (a generation counter), so
 * the newest save wins.
 */
export function TeamsNowBreaking({
  tournamentId,
  savedAt,
  kind,
}: {
  tournamentId: string;
  savedAt: number;
  kind: string | null;
}) {
  const { t } = useI18n();
  const [said, setSaid] = useState<TeamRulesLine>(null);
  const generation = useRef(0);
  const individual = kind === 'individual';

  useEffect(() => {
    const mine = ++generation.current;
    if (savedAt === 0 || individual) return;
    void breakingAfterSave(tournamentId).then((answer) => {
      if (mine === generation.current) setSaid(answer);
    });
  }, [tournamentId, savedAt, individual]);

  if (said === null || individual) return null;
  return (
    <p
      role="status"
      className="mt-4 rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-foreground"
    >
      {said === 'notChecked'
        ? t('organizer.teams.rules.notChecked')
        : t('organizer.teams.rules.nowBreak', { names: said.join(', ') })}
    </p>
  );
}
