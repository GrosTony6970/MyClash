import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SidePeople } from '@myclash/types/team-view';
import { I18nProvider } from '@/i18n/I18nProvider';
import { PersonConflictBanner } from './PersonConflictBanner';
import type { PersonClashMatch } from './person-clashes';
import { ANNA, TZ, longswordPool, lyonBout, side } from './person-clashes.fixtures';
import type { RefereeConflictInputsResult } from './schedule-reads';
import type { PoolBarRow, ScheduleMatch } from './schedule-types';
import { useBoardConflicts } from './useBoardConflicts';

/**
 * The fighter banner over the board's derivation (`useBoardConflicts`): the side-key lines run
 * on the bouts alone; the person lines need the person list; a refused list is said in its own
 * line, so an empty banner never reads as "nobody is in two places".
 */

const SENTENCE = 'The person check could not load: someone booked in two places may be missing.';

const card = (m: PersonClashMatch): ScheduleMatch => ({
  ...m,
  startedAt: null,
  endedAt: null,
  redFighterName: m.redSideId === 'reg-ben' ? 'Ben Okafor' : null,
  blueFighterName: null,
  tournamentColor: null,
  plannedDurationOverrideMinutes: null,
  poolRestMinutes: null,
});

/** Anna's Pool (13:30–14:00) and team Lyon at 14:10; Ben in two bouts at 09:00. */
const MATCHES = [
  longswordPool('LS1', '13:30', { redSideId: 'reg-anna' }),
  longswordPool('LS2', '13:40'),
  longswordPool('LS3', '13:50'),
  lyonBout('T1', '14:10'),
  longswordPool('B1', '09:00', { poolId: 'pool-ls-2', redSideId: 'reg-ben' }),
  longswordPool('B2', '09:00', { poolId: 'pool-ls-2', liceId: 'lice-2', redSideId: 'reg-ben' }),
].map(card);

const SIDES: SidePeople[] = [side('reg-anna', ANNA), side('team-lyon', ANNA)];
const loaded = (sides: SidePeople[]): RefereeConflictInputsResult => ({
  ok: true,
  assignments: [],
  registrations: [],
  teamMembers: [],
  sides,
  rules: {
    ownPool: true,
    ownPoolSpan: true,
    twoRoles: true,
    attendWorkshop: true,
    restSlots: 1,
    maxBoutsPerDay: 0,
  },
});
/** Anna's Pool bar runs 13:00–15:00 on New York's clock: her Pool meets Lyon's bout. */
const BAR: PoolBarRow = {
  competitionId: 't-ls',
  competitionRound: 1,
  dayIndex: 0,
  startTime: '13:00',
  endTime: '15:00',
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function Board(props: {
  matches: ScheduleMatch[];
  inputs: RefereeConflictInputsResult | null;
  poolBars: PoolBarRow[];
}) {
  const board = useBoardConflicts({ ...props, days: ['2026-06-13'], eventTz: TZ });
  return (
    <PersonConflictBanner conflicts={board.conflicts} unavailable={board.personCheckUnavailable} />
  );
}

function renderBoard(inputs: RefereeConflictInputsResult | null, poolBars: PoolBarRow[] = [BAR]) {
  act(() => {
    root.render(
      <I18nProvider locale="en">
        <Board matches={MATCHES} inputs={inputs} poolBars={poolBars} />
      </I18nProvider>,
    );
  });
  return [...container.querySelectorAll('li')].map((li) => li.textContent);
}

const BEN_LINE = 'Ben Okafor is in both B1 and B2 at 09:00';
const ANNA_LINE = 'Anna Roux is in both Pool 1 · Longsword Open and Pool A · Team Cup at 14:10';

describe('PersonConflictBanner over useBoardConflicts', () => {
  it('says a side and a person, each once, when the list is loaded', () => {
    expect(renderBoard(loaded(SIDES))).toEqual([BEN_LINE, ANNA_LINE]);
    expect(container.textContent).toContain('⚠ 2 scheduling conflicts');
    expect(container.textContent).not.toContain(SENTENCE);
  });

  it("reads the Pool bar on the Event's clock: without it her Pool ends before Lyon fights", () => {
    expect(renderBoard(loaded(SIDES), [])).toEqual([BEN_LINE]);
  });

  it('keeps the side-key lines and says the person check is missing when the list is refused', () => {
    expect(renderBoard({ ok: false, failure: null })).toEqual([BEN_LINE]);
    expect(container.textContent).toContain(SENTENCE);
  });

  it('shows the side-key lines alone, with no sentence, while the first read is out', () => {
    expect(renderBoard(null)).toEqual([BEN_LINE]);
    expect(container.textContent).not.toContain(SENTENCE);
  });

  it('says the sentence on its own when the list is refused and no side is booked twice', () => {
    act(() => {
      root.render(
        <I18nProvider locale="en">
          <PersonConflictBanner conflicts={[]} unavailable />
        </I18nProvider>,
      );
    });
    expect(container.textContent).toBe(SENTENCE);
  });

  it('says the day of a line on an Event of several days (UX U37)', () => {
    const line = {
      ...{ matchA: 'P1', matchB: 'P2', matchIds: ['b1'], personName: 'Anna', time: '10:00' },
    };
    act(() => {
      root.render(
        <I18nProvider locale="en">
          <PersonConflictBanner
            conflicts={[line]}
            unavailable={false}
            dayOf={({ matchIds }) => (matchIds[0] === 'b1' ? 'Sun 23 May' : null)}
          />
        </I18nProvider>,
      );
    });
    expect(container.querySelector('li')!.textContent).toBe(
      'Anna is in both P1 and P2 at 10:00 · Sun 23 May',
    );
  });

  it('shows nothing when nothing clashes and the check ran', () => {
    act(() => {
      root.render(
        <I18nProvider locale="en">
          <PersonConflictBanner conflicts={[]} unavailable={false} />
        </I18nProvider>,
      );
    });
    expect(container.innerHTML).toBe('');
  });
});
