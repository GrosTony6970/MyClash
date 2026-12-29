// @vitest-environment jsdom
/**
 * The piste tablet's bracket names each bout by the Tournament (ruling 1090). "Sabre Open" has no
 * weapon: its cards say `SAB-B-…`, as every other screen does. The bracket's answer holds no name
 * of the Tournament: the page passes it down from its list of bouts.
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { TournamentBracketSlotWire } from '@myclash/types/bracket-side';
import { afterEach, expect, it, vi } from 'vitest';
import { TournamentSections } from '../../app/lices/[liceId]/_components/TournamentSections';
import { I18nProvider } from '../i18n/I18nProvider';
import type { LiceMatch } from './lice-match-types';
import type { TournamentBracketPayload } from './tournament-context-types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BOUT: LiceMatch = {
  id: 'm-final',
  status: 'scheduled',
  poolId: null,
  scheduledAt: null,
  matchNumberLabel: 'F',
  roundCode: 'SAB-B-F-M1',
  redFighterName: 'Anna',
  blueFighterName: 'Bea',
  redColour: null,
  blueColour: null,
  redScore: 0,
  blueScore: 0,
  tournamentId: 't-sabre',
  tournamentName: 'Sabre Open',
  weapon: null,
  phaseType: 'single_elim',
  scoringConfig: null,
  referees: [],
};

/** The final, with nobody in it yet: a card draws its code all the same. */
const FINAL: TournamentBracketSlotWire = {
  id: 'slot-final',
  round: 1,
  position: 1,
  roundCode: 'SAB-B-F-M1',
  status: 'scheduled',
  matchId: 'm-final',
  redFighterName: null,
  blueFighterName: null,
  redClubAbbrev: null,
  blueClubAbbrev: null,
  redScore: null,
  blueScore: null,
  redRoundWins: 0,
  blueRoundWins: 0,
  duels: false,
  currentRound: 1,
  duelCount: null,
  redRegistrationId: null,
  blueRegistrationId: null,
  winnerRegistrationId: null,
  redSideId: null,
  blueSideId: null,
  winnerSideId: null,
  red: null,
  blue: null,
  scheduledAt: null,
  liceId: 'lice-1',
  liceName: 'Piste 1',
  referees: [],
  source_a_type: null,
  source_a_ref: null,
  source_b_type: null,
  source_b_ref: null,
  registration_a_id: null,
  registration_b_id: null,
};
const BRACKET: TournamentBracketPayload = {
  rounds: 1,
  bracketSize: 2,
  phaseType: 'single_elim',
  slots: [FINAL],
};

let root: Root;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("a Tournament with no weapon: the bracket's card starts with its name's letters", async () => {
  // jsdom scrolls nothing: the bracket brings this piste's bout into view.
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(BRACKET)),
  );
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const sections = createElement(TournamentSections, {
    matches: [BOUT],
    apiUrl: '',
    liceId: 'lice-1',
  });
  await act(async () =>
    root.render(createElement(I18nProvider, { locale: 'en', children: sections })),
  );
  await act(async () => host.querySelector('button')!.click());

  await vi.waitFor(() => expect(host.textContent).toContain('SAB-B-F-M1'));
});
