'use client';

import type {
  ReadableDraftAction,
  ReadablePerson,
  ReadableSavedTeam,
  ReadableTeamDraft,
  ReadableTeamRule,
  ReadableTeamsDraft,
} from '@myclash/types';
import { teamRuleFindingText } from '@myclash/types/team-rule-text';
import type { Translator } from '@myclash/next-i18n/client';
import { statusLabel } from '@myclash/ui';
import { DetailList, namesOf } from './PeopleDraftLines';
import {
  outLine,
  TeamDeleteLines,
  TeamDrawLines,
  TeamOutLines,
  TeamRatingsLines,
} from './TeamActionDraftLines';

/**
 * Claude's drafts of the teams of a team Tournament (slice S9): teams made or changed, a draw, one deleted,
 * taken out or brought back, and their ratings read again.
 */
export type TeamDraft = ReadableTeamDraft;
const TEAM_KINDS: ReadonlySet<string> = new Set<TeamDraft['kind']>([
  'save_teams',
  'delete_team',
  'draw_teams',
  'set_team_out',
  'refresh_team_ratings',
]);
export const isTeamDraft = (action: ReadableDraftAction): action is TeamDraft =>
  TEAM_KINDS.has(action.kind);

const orNobody = (person: ReadablePerson | null, t: Translator) =>
  person ? namesOf([person], t) : t('organizer.aiAssistant.readable.crewNobody');

/** "seat 2", or "in reserve". */
const placeWords = (seat: number | null, t: Translator) =>
  seat === null
    ? t('organizer.aiAssistant.readable.teamReserve')
    : t('organizer.aiAssistant.readable.teamSeat', { seat });

/** "Paul Petit (seat 2), Anna Costa (in reserve)". */
const placedWords = (
  people: ReadonlyArray<ReadablePerson & { seat: number | null }>,
  t: Translator,
) =>
  people
    .map(({ seat, ...person }) => `${namesOf([person], t)} (${placeWords(seat, t)})`)
    .join(', ');

const colorWords = (color: string | null, t: Translator) =>
  color === null ? t('organizer.teams.colorNone') : statusLabel('color', color, t);
const seedWords = (seed: number | null, t: Translator) =>
  seed === null ? t('organizer.aiAssistant.readable.teamNoSeed') : String(seed);

/**
 * What each team is called: its name, and more when another team of the draft has it. "Lyon A" renamed to
 * "Lyon C" and a new "Lyon A" are two teams.
 */
function calledInDraft(teams: readonly ReadableSavedTeam[], t: Translator): string[] {
  return teams.map(({ team, isNew, newName }, at) => {
    if (team === undefined) return t('organizer.aiAssistant.readable.roundTeamNoName');
    const twin = teams.some(
      (one, i) =>
        i !== at && one.team?.localeCompare(team, undefined, { sensitivity: 'base' }) === 0,
    );
    if (twin && isNew) return t('organizer.aiAssistant.readable.teamTheNewOne', { team });
    return twin && newName !== undefined
      ? t('organizer.aiAssistant.readable.teamNowCalled', { team, name: newName })
      : team;
  });
}

/** The name, the size, the colour and the seed: one line for each that changes. */
function partLines(
  { out, isNew, newName, size, color, seed, after }: ReadableSavedTeam,
  team: string,
  t: Translator,
) {
  return [
    ...(isNew
      ? [t('organizer.aiAssistant.readable.teamNew', { team, count: after.seats.length })]
      : []),
    ...outLine(out, team, t),
    ...(newName === undefined
      ? []
      : [t('organizer.aiAssistant.readable.teamNewName', { team, name: newName })]),
    ...(size ? [t('organizer.aiAssistant.readable.teamSize', { team, ...size })] : []),
    ...(color
      ? [
          t('organizer.aiAssistant.readable.teamColor', {
            team,
            before: colorWords(color.before, t),
            after: colorWords(color.after, t),
          }),
        ]
      : []),
    ...(seed
      ? [
          t('organizer.aiAssistant.readable.teamSeed', {
            team,
            before: seedWords(seed.before, t),
            after: seedWords(seed.after, t),
          }),
        ]
      : []),
  ];
}

/** Who comes, who goes, who moves and who is Captain: a new team's people are its whole roster, said after. */
function peopleLines(one: ReadableSavedTeam, team: string, t: Translator) {
  const { isNew, joins, leaves, moves, captain } = one;
  if (isNew) return [];
  return [
    ...(joins.length > 0
      ? [t('organizer.aiAssistant.readable.teamJoins', { team, names: placedWords(joins, t) })]
      : []),
    ...(leaves.length > 0
      ? [t('organizer.aiAssistant.readable.teamLeaves', { team, names: placedWords(leaves, t) })]
      : []),
    ...moves.map(({ from, to, ...person }) =>
      t('organizer.aiAssistant.readable.teamMoves', {
        team,
        name: namesOf([person], t),
        from: placeWords(from, t),
        to: placeWords(to, t),
      }),
    ),
    ...(captain
      ? [
          t('organizer.aiAssistant.readable.teamCaptain', {
            team,
            before: orNobody(captain.before, t),
            after: orNobody(captain.after, t),
          }),
        ]
      : []),
  ];
}

/** The whole team after the draft: each seat, the empty ones too, the Reserves and the Captain. */
function afterLines({ after }: ReadableSavedTeam, team: string, t: Translator) {
  const { seats, reserves, captain } = after;
  const list = seats.map(({ seat, weapon, person }) =>
    t('organizer.aiAssistant.readable.teamSeatHolder', {
      seat: weapon ? `${seat}, ${weapon}` : seat,
      name: orNobody(person, t),
    }),
  );
  return [
    t('organizer.aiAssistant.readable.teamAfter', { team, seats: list.join(' · ') }),
    ...(reserves.length > 0
      ? [
          t('organizer.aiAssistant.readable.teamReserves', {
            team,
            names: namesOf(reserves, t),
          }),
        ]
      : []),
    ...(captain
      ? [t('organizer.aiAssistant.readable.teamCaptainIs', { team, name: namesOf([captain], t) })]
      : []),
  ];
}

const RULE_WORDS = {
  now: 'organizer.aiAssistant.readable.teamRuleAcceptedNow',
  before: 'organizer.aiAssistant.readable.teamRuleAcceptedBefore',
} as const;

/** A team rule the team does not meet, and whether the yes accepts it. */
export function ruleLine(found: ReadableTeamRule, team: string, t: Translator): string {
  const rule = teamRuleFindingText(t, found, namesOf(found.people, t));
  return t(
    found.accepted ? RULE_WORDS[found.accepted] : 'organizer.aiAssistant.readable.teamRule',
    { team, rule },
  );
}

/** What the organiser should know of the team, each only when it is so. */
function noticeLines(one: ReadableSavedTeam, team: string, t: Translator) {
  return [
    ...one.rules.map((found) => ruleLine(found, team, t)),
    ...(one.ratingsNotRead
      ? [t('organizer.aiAssistant.readable.teamRatingsNotRead', { team })]
      : []),
    ...(one.inNoPool ? [t('organizer.aiAssistant.readable.teamInNoPool', { team })] : []),
    ...(one.mayMoveReferees
      ? [t('organizer.aiAssistant.readable.teamMayMoveReferees', { team })]
      : []),
    ...(one.notFullyChecked
      ? [t('organizer.aiAssistant.readable.teamNotFullyChecked', { team })]
      : []),
  ];
}

/**
 * Claude's draft of teams (slice S9, ruling 1080.4): team by team, what changes, then the whole team after it.
 * Every line starts with its team: "seat 3: nobody" is said of several. A person's name goes through
 * `personName` (`namesOf`); a team's stands as it was typed.
 */
function SavedTeamsLines({ action, t }: { action: ReadableTeamsDraft; t: Translator }) {
  const { teams, rulesUnreadable } = action;
  const called = calledInDraft(teams, t);
  const tournament = action.tournament ?? t('organizer.aiAssistant.readable.tournamentNoName');
  return (
    <>
      {t('organizer.aiAssistant.readable.saveTeams', { tournament })}
      <DetailList
        lines={[
          ...teams.flatMap((one, at) => {
            const team = called[at]!;
            return [
              ...partLines(one, team, t),
              ...peopleLines(one, team, t),
              ...afterLines(one, team, t),
              ...noticeLines(one, team, t),
            ];
          }),
          ...(rulesUnreadable ? [t('organizer.teams.rules.notChecked')] : []),
        ]}
      />
    </>
  );
}

/** A draft of the teams, in its own words. */
export function TeamLines({ action, t }: { action: TeamDraft; t: Translator }) {
  if (action.kind === 'delete_team') return <TeamDeleteLines action={action} t={t} />;
  if (action.kind === 'draw_teams') return <TeamDrawLines action={action} t={t} />;
  if (action.kind === 'set_team_out') return <TeamOutLines action={action} t={t} />;
  if (action.kind === 'refresh_team_ratings') return <TeamRatingsLines action={action} t={t} />;
  return <SavedTeamsLines action={action} t={t} />;
}
