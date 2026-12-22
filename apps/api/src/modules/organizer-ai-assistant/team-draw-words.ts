/**
 * team-draw-words.ts — why Claude's Team draw cannot be drafted (slice S9, ruling 1080.10), in English, by
 * name. Said before a draft is saved, never after a yes. Each says the way on.
 */
import { shownName } from '../persons/person-by-name';
import type { TeamsGround } from './teams-save-ground';
import { teamCalled } from './teams-save-words';

type Body = Record<string, unknown>;

/** Everybody of the draw who is on a team already, each with the team; an out team holds them too. */
function seatedWords({ teams }: TeamsGround, people: unknown): string {
  const seated = Array.isArray(people)
    ? (people as { personName: string; teamName: string }[])
    : [];
  const words = seated.map(({ personName, teamName }) => {
    const out = teams.find((team) => team.name === teamName)?.outStatus;
    return `${shownName(personName) ?? 'somebody'} is on ${teamCalled(shownName(teamName) ?? 'a team', out)}`;
  });
  return (
    `On a team already: ${words.join('; ')}. Draw without them, or take them off their team first ` +
    '(draft_teams).'
  );
}

const SAID: Readonly<Record<string, (ground: TeamsGround, body: Body, params: Body) => string>> = {
  team_size_required: () =>
    'This Tournament has no team size: ask how many seats a team has, and set it first ' +
    '(draft_tournament_settings, `teamSize`).',
  // The size of the Tournament is outside its own size rule: every drawn team would break it.
  team_composition: () =>
    'The team size of this Tournament is not one its size rule takes, so no team can be drawn: change the ' +
    'size first (draft_tournament_settings, `teamSize`), or the rule in MyClash.',
  team_draw_too_few: (_, { ticked, size }) =>
    `${String(ticked)} people make no whole team of ${String(size)}: name more people, or change the size of ` +
    'the teams first (draft_tournament_settings, `teamSize`).',
  team_draw_drawn: () =>
    'The Pools or the bracket of this Tournament are drawn, so its teams can no longer be drawn. ' +
    'draft_teams still makes a team by name.',
  team_draw_full: (_ground, _body, { inCount, drawn, cap }) =>
    `This Tournament takes at most ${String(cap)} teams and has ${String(inCount)}: ${String(drawn)} more do ` +
    'not fit. Raise its maximum first (draft_tournament_settings), or draw fewer people.',
  team_member_elsewhere: (ground, _, { people }) => seatedWords(ground, people),
  team_member_gone: () =>
    'Somebody of this draw was deleted, or came onto a team, just now. Ask again.',
  team_draw_no_weapon: () =>
    'This Tournament has no weapon that MyClash knows ratings of, so there is no order by rating: ask ' +
    'whether to draw at random, or give it a weapon first (draft_tournament_settings).',
  team_draw_ratings_not_read: () =>
    'HEMA Ratings could not be read, so there is no order by rating now: ask whether to draw at random, or ' +
    'try again later.',
  // It was a team Tournament, and there, when the tool read it.
  entrant_kind_mismatch: () => 'This Tournament changed just now. Ask again.',
  tournament_not_found: () => 'This Tournament changed just now. Ask again.',
};

/** What the owner's refusal means here; null for one that is not a draw's. */
export function drawRefusal(ground: TeamsGround, code: string, body: Body): string | null {
  if (!Object.hasOwn(SAID, code)) return null;
  return SAID[code]!(ground, body, Object(body['params']) as Body);
}
