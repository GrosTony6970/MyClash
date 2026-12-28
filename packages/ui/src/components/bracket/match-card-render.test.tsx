import { renderToStaticMarkup } from 'react-dom/server';
import type { BracketSideWire } from '@myclash/types/bracket-side';
import { describe, expect, it } from 'vitest';

import { MatchCard } from './MatchCard';
import { MedalPodium } from './MedalPodium';
import { BracketHighlightContext } from './highlight-context';
import { refereeRowKey } from './referee-row-key';
import type { BracketSlotData } from './types';

/**
 * Which bracket cards a piste operator may open.
 *
 * The scoring app's piste screen sets `highlightLiceId`, and that scopes the
 * whole bracket: this Lice's cards are ringed and live, every other card is
 * dimmed and inert. The rule is not cosmetic — the match list and the pool
 * table on that same screen already refuse to open another piste's bout,
 * because a tap that opens someone else's pad mid-event is how a bout gets
 * recorded twice.
 *
 * The last test is the one that earns its keep. Admin sets NO `highlightLiceId`
 * and depends on empty slots staying clickable to open its override modal, so a
 * well-meaning "cards without a match should never be clickable" would break a
 * flow in a different app with nothing else to catch it.
 *
 * `renderToStaticMarkup` rather than a DOM: `role` and the dim class are both in
 * the markup, and this package has no RTL — see `sortable-header-render.test.ts`.
 */

const MINE = 'lice-mine';
const THEIRS = 'lice-theirs';

function slot(over: Partial<BracketSlotData> = {}): BracketSlotData {
  return {
    id: 'slot-1',
    round: 1,
    position: 0,
    redFighterName: 'Marie Dubois',
    blueFighterName: 'Jean Bisaigre',
    redScore: 6,
    blueScore: 4,
    status: 'completed',
    matchId: 'match-1',
    liceId: MINE,
    redSideId: 'reg-marie',
    blueSideId: 'reg-jean',
    // The card crowns the stored winner, never the higher score.
    winnerSideId: 'reg-marie',
    red: fighter('reg-marie', 'Marie Dubois'),
    blue: fighter('reg-jean', 'Jean Bisaigre'),
    ...over,
  };
}

function fighter(registrationId: string, name: string): BracketSideWire {
  return {
    sideId: registrationId,
    kind: 'individual',
    registrationId,
    teamId: null,
    name,
    clubAbbrev: null,
    colour: null,
  };
}

describe('MatchCard: the link to the scoring pad (ruling 1881)', () => {
  const card = (over: Partial<BracketSlotData>, scoreHref?: (matchId: string) => string) =>
    renderToStaticMarkup(
      <BracketHighlightContext.Provider value={scoreHref ? { scoreHref } : {}}>
        <MatchCard t={say} slot={slot(over)} redColor="red" blueColor="blue" roundCode="LSW-F" />
      </BracketHighlightContext.Provider>,
    );
  const pad = (matchId: string) => `/staff/matches/${matchId}`;

  it('names the bout it scores', () => {
    const html = card({}, pad);
    expect(html).toContain('href="/staff/matches/match-1"');
    expect(html).toMatch(/<a [^>]*>[^<]+<span class="sr-only"> LSW-F<\/span><\/a>/);
  });

  it('is not there for a slot with no bout, nor where the app gives no pad', () => {
    expect(card({ matchId: null }, pad)).not.toContain('<a ');
    expect(card({})).not.toContain('<a ');
  });
});

function markup(over: Partial<BracketSlotData>, highlightLiceId: string | null) {
  return renderToStaticMarkup(
    <BracketHighlightContext.Provider value={{ highlightLiceId }}>
      <MatchCard t={say} slot={slot(over)} redColor="red" blueColor="blue" onClick={() => {}} />
    </BracketHighlightContext.Provider>,
  );
}

/** A translator that shows the key it is asked for, so a test can read which word was used. */
const say = (key: string) => `<${key}>`;

const isClickable = (html: string) => html.includes('role="button"');
const isDimmed = (html: string) => html.includes('opacity-60');

describe('the reader among the referees of a card', () => {
  it('two people in one role: "You" is on one of them only', () => {
    const chip = (displayName: string) => ({
      role: 'assessor',
      roleLabel: 'Assessor',
      displayName,
      status: 'confirmed',
      skillColor: 'blue',
    });
    const html = renderToStaticMarkup(
      <BracketHighlightContext.Provider
        value={{
          showReferees: true,
          youLabel: 'YOU',
          refereeSelfKeys: new Set([refereeRowKey('slot-1', 'assessor', 'Rita Ref')]),
        }}
      >
        <MatchCard
          t={say}
          slot={slot({ referees: [chip('Marc Blanc'), chip('Rita Ref')] })}
          redColor="red"
          blueColor="blue"
        />
      </BracketHighlightContext.Provider>,
    );
    expect(html.split('YOU')).toHaveLength(2);
    expect(html.indexOf('Rita Ref')).toBeLessThan(html.indexOf('YOU'));
    expect(html.indexOf('Marc Blanc')).toBeLessThan(html.indexOf('Rita Ref'));
  });
});

describe('MatchCard words', () => {
  it("says its bout's state with the shared bout word, never an English one of its own (X1, X4)", () => {
    const html = markup({ status: 'completed' }, null);
    expect(html).toContain('&lt;common.status.match.completed&gt;');
    expect(html).not.toContain('Completed');
    // The server sends the bout's own state: a paused bout is Paused, not "Pending".
    expect(markup({ status: 'paused' }, null)).toContain('&lt;common.status.match.paused&gt;');
    expect(markup({ status: 'scheduled' }, null)).toContain(
      '&lt;common.status.match.scheduled&gt;',
    );
  });
});

// The clock halted, the bout is still on the piste: its card went grey, as one not started.
it.each([
  ['running', true],
  ['paused', true],
  ['scheduled', false],
])('a %s bout looks live: %s', (status, live) => {
  const html = markup({ status, winnerSideId: null }, null);
  expect(html.includes('animate-pulse')).toBe(live);
  expect(html.includes('border-amber-200')).toBe(live);
  expect(html.includes('bg-amber-100')).toBe(live);
});

describe("MatchCard winner's score", () => {
  // The chip is a solid fill in the side's colour. It wrote white whatever the colour, so the
  // winning score of a yellow or a white side could not be read (known-deviations D26).
  const winner = (redColor: 'red' | 'yellow' | 'white') =>
    renderToStaticMarkup(<MatchCard t={say} slot={slot()} redColor={redColor} blueColor="blue" />);

  it('is white on a deep side colour', () => {
    expect(winner('red')).toContain('bg-red-700 text-white font-bold');
  });

  it.each([
    ['yellow', 'bg-yellow-400'],
    ['white', 'bg-slate-100'],
  ] as const)('is dark on a %s side', (color, fill) => {
    const html = winner(color);
    expect(html).toContain(`${fill} text-slate-900 font-bold`);
    expect(html).not.toContain('text-white');
  });
});

describe('MatchCard movements', () => {
  /** The class list of the span that prints this text. */
  const classOf = (html: string, text: string) =>
    html.match(new RegExp(`class="([^"]*)">${text}</span>`))![1]!.split(' ');
  const draw = (moves: object = {}) =>
    renderToStaticMarkup(
      <MatchCard t={say} slot={slot()} redColor="red" blueColor="blue" {...moves} />,
    );

  it('is still unless it is told', () => {
    for (const html of [draw(), draw({ slideRed: false, stampBlue: false })])
      expect(html).not.toMatch(/motion-/);
    // Nor does it leave a space behind in a class.
    expect(draw()).not.toMatch(/class="[^"]* "/);
  });

  it.each([
    ['slideRed', 'Marie Dubois', 'motion-slide-in'],
    ['slideBlue', 'Jean Bisaigre', 'motion-slide-in'],
    ['stampRed', '6', 'motion-stamp'],
    ['stampBlue', '4', 'motion-stamp'],
  ])('%s moves "%s" alone', (move, text, motion) => {
    const html = draw({ [move]: true });
    expect(classOf(html, text)).toContain(motion);
    expect(html.match(/motion-/g)).toHaveLength(1);
  });
});

describe('MatchCard on a team bout', () => {
  const team = (teamId: string, name: string, colour: string | null): BracketSideWire => ({
    sideId: teamId,
    kind: 'team',
    registrationId: null,
    teamId,
    name,
    clubAbbrev: null,
    colour,
  });
  const teamSlot = (over: Partial<BracketSlotData> = {}) =>
    slot({
      redFighterName: 'Les Lions',
      blueFighterName: 'Les Ours',
      redClubAbbrev: 'LEAK',
      redSideId: 'team-lions',
      blueSideId: 'team-ours',
      winnerSideId: 'team-lions',
      red: team('team-lions', 'Les Lions', 'green'),
      blue: team('team-ours', 'Les Ours', null),
      ...over,
    });
  const render = (s: BracketSlotData, highlightSideId?: string) =>
    renderToStaticMarkup(
      <BracketHighlightContext.Provider value={{ highlightSideId, youLabel: 'YOU' }}>
        <MatchCard t={say} slot={s} redColor="red" blueColor="blue" />
      </BracketHighlightContext.Provider>,
    );

  it("draws a team's colour chip and no club", () => {
    const html = render(teamSlot());
    expect(html.match(/rounded-full ring-1/g)).toHaveLength(1);
    expect(html).toContain('bg-green-');
    expect(html).not.toContain('LEAK');
  });

  it('bolds the recorded winner by side id, a forfeit won on the lower score', () => {
    const html = render(teamSlot({ redScore: 0, blueScore: 3, winnerSideId: 'team-lions' }));
    expect(html).toContain(
      'title="Les Lions" class="min-w-0 flex-1 truncate text-xs font-semibold',
    );
    expect(html).not.toContain(
      'title="Les Ours" class="min-w-0 flex-1 truncate text-xs font-semibold',
    );
  });

  // A member's side is her team (ruling 1137): the card marks the row whose side key is hers.
  it('marks her team’s row "you", and only that row', () => {
    const html = render(teamSlot(), 'team-lions');
    expect(html.match(/YOU/g)).toHaveLength(1);
    expect(html.indexOf('YOU')).toBeLessThan(html.indexOf('Les Ours'));
    expect(render(teamSlot(), 'team-nobody')).not.toContain('YOU');
  });

  // A reader with no Registration sends an empty highlight; a row whose id was read as '' must
  // not match it: two empty ids are not one Fighter.
  it('marks nobody "you" under an empty highlight, even a row with an empty id', () => {
    expect(render(slot({ redSideId: '', blueSideId: '' }), '')).not.toContain('YOU');
  });

  it('leaves an individual row unchanged: no chip, its club, its "you"', () => {
    const html = render(
      slot({
        redClubAbbrev: 'PAR',
        red: { ...fighter('reg-marie', 'Marie Dubois'), clubAbbrev: 'PAR' },
      }),
      'reg-marie',
    );
    expect(html).not.toContain('rounded-full ring-1');
    expect(html).toContain('PAR');
    expect(html).toContain('YOU');
  });
});

describe('MedalPodium on a team', () => {
  const LABELS = {
    title: 'Podium',
    gold: 'Gold',
    silver: 'Silver',
    bronze: 'Bronze',
    fourth: '4th',
    tbd: 'TBD',
  };
  it('draws the chip before a team name and none before a Fighter', () => {
    const draw = (gold: { fighterName: string; colour?: string }) =>
      renderToStaticMarkup(<MedalPodium podium={{ gold }} labels={LABELS} />);
    expect(draw({ fighterName: 'Les Lions', colour: 'green' })).toContain('bg-green-');
    expect(draw({ fighterName: 'Marie' })).not.toContain('rounded-full ring-1');
  });
});

describe('MatchCard referees', () => {
  it("names a referee duty with no role in the reader's word, never in English", () => {
    const html = renderToStaticMarkup(
      <BracketHighlightContext.Provider value={{ showReferees: true }}>
        <MatchCard
          t={say}
          slot={slot({
            referees: [{ role: null, displayName: 'Léa', status: 'assigned', skillColor: 'slate' }],
          })}
          redColor="red"
          blueColor="blue"
        />
      </BracketHighlightContext.Provider>,
    );
    expect(html).toContain('&lt;common.bracket.referee&gt;');
    expect(html).not.toContain('>Referee<');
  });
});

describe('MatchCard on a Lice-scoped bracket', () => {
  it('opens a match on this Lice', () => {
    expect(isClickable(markup({ liceId: MINE }, MINE))).toBe(true);
  });

  it('refuses a match on another Lice, and says so by dimming it', () => {
    const html = markup({ liceId: THEIRS }, MINE);

    expect(isClickable(html)).toBe(false);
    expect(isDimmed(html)).toBe(true);
  });

  it('leaves this Lice own card undimmed', () => {
    expect(isDimmed(markup({ liceId: MINE }, MINE))).toBe(false);
  });

  it('refuses a slot with no match yet, even on this Lice', () => {
    // A TBD card has nothing to open. A control that cannot act must not look
    // like one.
    expect(isClickable(markup({ liceId: MINE, matchId: null }, MINE))).toBe(false);
  });
});

describe('MatchCard with no Lice scope — the admin and public brackets', () => {
  it('keeps an empty slot clickable, which is how admin opens its override modal', () => {
    expect(isClickable(markup({ matchId: null, liceId: null }, null))).toBe(true);
  });

  it('keeps a card on any Lice clickable, and dims nothing', () => {
    const html = markup({ liceId: THEIRS }, null);

    expect(isClickable(html)).toBe(true);
    expect(isDimmed(html)).toBe(false);
  });
});
