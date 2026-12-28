/**
 * What a Fighter's own entries give to a recap: the reads of `fighter-reads.ts`, side by side where they can be, put
 * into the rules of `cards-fighter.ts`. It answers candidates for the places and the best win, and finished
 * cards for the rest.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { reportDatabaseFault } from '../../common/database-failed';
import { isOver } from '../../common/live-status';
import { logReason } from '../../common/log-reason';
import { afterblowModeOf, boutEngineOf, boutRulesOf } from '../matches/bout-rules';
import type { RulesetResolver } from '../matches/ruleset-resolver.service';
import { scoredMatchFormat, scoredRuleset } from '../matches/scored-match-format';
import type { KeptPlacementsService } from '../tournament-placement/kept-placements.service';
import {
  bestNumberOf,
  everyoneHasAProfile,
  type HerBout,
  herBoutsOf,
  type HerSheet,
  peopleMetOf,
  placeCandidateOf,
  type Pricing,
  scoreLineOf,
  sheetOf,
  winsOf,
} from './cards-fighter';
import {
  type HerBoutRow,
  type HerEntryRow,
  readHerBouts,
  readHerEntries,
  readHits,
  readMet,
  readMetBefore,
  readPenalties,
} from './fighter-reads';
import { bestWinOf, type PlaceCandidate, type RecapCards, type WinCandidate } from './pick-cards';
import type { RecapPerson } from './recap-parts';
import { groupedBy, idsOf } from './recap-reads';

export interface FighterDeps {
  db: SupabaseClient;
  placements: KeptPlacementsService;
  rulesets: RulesetResolver;
}

export interface FighterPart {
  bouts: number;
  weapons: string[];
  places: PlaceCandidate[];
  bestWin: WinCandidate | undefined;
  cards: RecapCards;
}

/**
 * A part of a card that could not be read is left out, and reported (ruling 1922): never guessed, and never a
 * reason to answer no recap. Only the places are not read through this: a recap without them would look wrong.
 */
export async function orLeftOut<T>(what: string, read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    reportDatabaseFault(`${what} (${logReason(error)})`, {}, 'me/events/recap');
    return undefined;
  }
}

/** `firstDay` is the Event's: whom she met before is asked of the public Events that began earlier. */
export async function readFighterPart(
  deps: FighterDeps,
  personId: string,
  globalPersonId: RecapPerson['globalPersonId'],
  firstDay: string,
): Promise<FighterPart> {
  const { db } = deps;
  const entries = await readHerEntries(db, personId);
  const bouts = herBoutsOf(entries, await readHerBouts(db, entries));
  const win = bestWinOf(winsOf(bouts));
  const [places, sheets, penalties, peopleMet] = await Promise.all([
    placesOf(deps.placements, entries, bouts),
    orLeftOut('the Exchanges of a recap', () => readSheets(deps, bouts)),
    win && orLeftOut('the cards of a best win', () => readPenalties(db, win.bout.id)),
    orLeftOut('the people of a recap', () => readPeopleMet(db, bouts, globalPersonId, firstDay)),
  ]);
  const bestNumber = bestNumberOf(bouts, sheets);
  return {
    bouts: bouts.length,
    weapons: idsOf(bouts.map(({ entry }) => entry.tournaments.weapon)),
    places,
    bestWin: win && withLine(win, sheets, penalties),
    cards: { peopleMet, ...(bestNumber && { [bestNumber.kind]: bestNumber }) },
  };
}

/** The places are asked of the kept rankings: on Monday morning everybody opens the recap at once (ruling 1921). */
async function placesOf(
  placements: KeptPlacementsService,
  entries: readonly HerEntryRow[],
  bouts: readonly HerBout[],
): Promise<PlaceCandidate[]> {
  const fought = entries.filter((entry) => bouts.some((bout) => bout.entry.id === entry.id));
  const candidates = await Promise.all(
    fought.map(async (entry) => {
      const { id, status, events } = entry.tournaments;
      const ranking = await placements.of(id, status === 'completed' || isOver(events?.status));
      return placeCandidateOf(entry, bouts, ranking);
    }),
  );
  return candidates.filter((candidate) => candidate !== undefined);
}

/** Her bouts' Exchanges, priced under the rules each bout was fought under, by bout. */
async function readSheets(
  { db, rulesets }: FighterDeps,
  bouts: readonly HerBout[],
): Promise<Map<string, HerSheet>> {
  const hits = groupedBy(
    await readHits(
      db,
      bouts.map(({ id }) => id),
    ),
    (hit) => hit.match_id,
  );
  const sheets = new Map<string, HerSheet>();
  // One after the other: the resolver keeps an engine once it is read, so the next bout does not read it.
  for (const bout of bouts) {
    const pricing = await pricingOf(rulesets, bout.row);
    sheets.set(bout.id, sheetOf(bout, hits.get(bout.id) ?? [], pricing));
  }
  return sheets;
}

/** The afterblow mode and the format the scorer read, unit included (`MatchesService.getBoutPricing`). */
async function pricingOf(rulesets: RulesetResolver, row: HerBoutRow): Promise<Pricing> {
  const rules = boutRulesOf(row);
  const { code, version } = boutEngineOf(row);
  const ruleset = await scoredRuleset(rulesets, code, version);
  return {
    matchFormat: scoredMatchFormat(rules.rulesetConfig, ruleset),
    afterblowMode: afterblowModeOf(rules),
  };
}

function withLine(
  { bout, depth, card }: WinCandidate & { bout: HerBout },
  sheets: ReadonlyMap<string, HerSheet> | undefined,
  penalties: Awaited<ReturnType<typeof readPenalties>> | undefined,
): WinCandidate {
  const sheet = sheets?.get(bout.id);
  const line = sheet && penalties ? scoreLineOf(bout, sheet, penalties) : null;
  return { depth, card: { ...card, line } };
}

async function readPeopleMet(
  db: SupabaseClient,
  bouts: readonly HerBout[],
  profileId: string | null,
  firstDay: string,
) {
  const met = await readMet(db, idsOf(bouts.map(({ opponentEntryId }) => opponentEntryId)));
  const asked = profileId !== null && met.length > 0 && everyoneHasAProfile(met);
  return peopleMetOf(met, asked ? await readMetBefore(db, profileId, firstDay) : null);
}
