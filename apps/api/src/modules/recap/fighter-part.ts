/**
 * What a Fighter's own entries give to a recap: the reads of `fighter-reads.ts`, side by side where they can be, put
 * into the rules of `cards-fighter.ts`. It answers candidates for the places and the best win, and finished
 * cards for the rest.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { isOver } from '../../common/live-status';
import { afterblowModeOf, boutEngineOf, boutRulesOf } from '../matches/bout-rules';
import type { RulesetResolver } from '../matches/ruleset-resolver.service';
import { scoredMatchFormat, scoredRuleset } from '../matches/scored-match-format';
import type { KeptPlacementsService } from '../tournament-placement/kept-placements.service';
import {
  bestNumberOf,
  type Entrant,
  everyoneHasAProfile,
  type HerBout,
  herBoutsOf,
  type HerSheet,
  peopleMetOf,
  placeableOf,
  placeCandidateOf,
  type Pricing,
  scoreLineOf,
  sheetOf,
  winsOf,
} from './cards-fighter';
import {
  type BesideHits,
  type HerBoutRow,
  readCorrections,
  readHerBouts,
  readHerEntries,
  readHits,
  readLastChange,
  readMet,
  readMetBefore,
  readPenalties,
} from './fighter-reads';
import { orLeftOut } from './left-out';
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
  const [places, sheets, beside, peopleMet] = await Promise.all([
    placesOf(deps, entries, bouts),
    orLeftOut('the Exchanges of a recap', () => readSheets(deps, bouts)),
    win && readBesideHits(db, win.bout),
    orLeftOut('the people of a recap', () => readPeopleMet(db, bouts, globalPersonId, firstDay)),
  ]);
  const bestNumber = bestNumberOf(bouts, sheets);
  return {
    bouts: bouts.length,
    weapons: idsOf(bouts.map(({ entry }) => entry.tournaments.weapon)),
    places,
    bestWin: win && withLine(win, sheets, beside),
    cards: { peopleMet, ...(bestNumber && { [bestNumber.kind]: bestNumber }) },
  };
}

/**
 * The places are asked of the kept rankings: on Monday morning everybody opens the recap at once (ruling 1921). The
 * best win is read at each ask, so a ranking is kept only until a bout of its Tournament changes, or
 * the organiser answers about level entrants (rulings 1941, 1987).
 */
export async function placesOf(
  { db, placements }: FighterDeps,
  entries: readonly Entrant[],
  bouts: readonly HerBout[],
): Promise<PlaceCandidate[]> {
  const placeable = placeableOf(entries, bouts);
  // Each Tournament once: somebody can have fought for two teams of it.
  const tournaments = new Map(placeable.map(({ tournaments: of }) => [of.id, of]));
  const rankings = new Map(
    await Promise.all(
      [...tournaments.values()].map(async ({ id, status, events }) => {
        const over = status === 'completed' || isOver(events?.status);
        return [id, await placements.of(id, over, await readLastChange(db, id))] as const;
      }),
    ),
  );
  return placeable.flatMap(
    (entry) => placeCandidateOf(entry, bouts, rankings.get(entry.tournaments.id)!) ?? [],
  );
}

const readBesideHits = (db: SupabaseClient, { id }: HerBout) =>
  orLeftOut('the cards and score corrections of a best win', async () => {
    const [penalties, corrections] = await Promise.all([
      readPenalties(db, id),
      readCorrections(db, id),
    ]);
    return { penalties, corrections };
  });

/** A win with the line of its score, for a caller that read no Exchange. One of rounds or duels has none. */
export async function readWithLine(
  deps: FighterDeps,
  win: WinCandidate & { bout: HerBout },
): Promise<WinCandidate> {
  if (win.bout.roundsRun) return win;
  const [sheets, beside] = await Promise.all([
    orLeftOut('the Exchanges of a recap', () => readSheets(deps, [win.bout])),
    readBesideHits(deps.db, win.bout),
  ]);
  return withLine(win, sheets, beside);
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
  beside: BesideHits | undefined,
): WinCandidate {
  const sheet = sheets?.get(bout.id);
  const line = sheet && beside ? scoreLineOf(bout, sheet, beside) : null;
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
