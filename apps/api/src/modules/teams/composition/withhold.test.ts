/**
 * C12 at the Teams list's wire (slice 7b, Call 56): a women finding names a gender, a contact field
 * (rulings 1259, 1267), so only a reader who may read contact fields receives it.
 *
 * The story: Paris has Zoé and Sam on its two seats, under "at least one woman on the seats". Zoé's
 * gender is not known, Sam is a man. Marc is an editor; Lina keeps score (read-only). Before C12,
 * Lina read "Zoé: gender not known" on Paris's row.
 */
import type { TeamComposition, TeamRule } from '@myclash/types/team-rules';
import type { TeamWire } from '@myclash/types/team-view';
import { describe, expect, it, vi } from 'vitest';
import { factsOf, type Named } from './composition.fixtures';
import { compositionOf } from './evaluate';
import { acceptanceKeysOf } from './keys';
import { compositionForReader, listForReader } from './withhold';

const WOMEN: TeamRule = { kind: 'women', min: 1 };
const CLUB_SAME: TeamRule = { kind: 'club_same', min: 2 };
const SAM: Named = { name: 'Sam', club: 'lyon', gender: 'man' };
const paris = (zoe: Named = { name: 'Zoé', club: 'paris' }) =>
  factsOf({ size: 2, seats: [zoe, SAM] });

/** Paris judged by the real evaluator, as the list judges it. */
const judged = (rules: TeamRule[], facts = paris()): TeamComposition =>
  compositionOf(rules, facts, [], false)!;

describe('compositionForReader', () => {
  it('Lina reads Paris: "Missing data", no women finding, and the fact that one is withheld', () => {
    expect(compositionForReader(judged([WOMEN]), false)).toStrictEqual({
      verdict: 'missing',
      findings: [],
      rulesUnreadable: false,
      withheld: true,
    });
  });

  it('Marc reads the same team: the women finding naming Zoé, and no withheld key', () => {
    const read = compositionForReader(judged([WOMEN]), true);
    expect(read?.findings).toStrictEqual([
      {
        kind: 'women',
        status: 'missing',
        numbers: { count: 0, min: 1 },
        personIds: ['zoé'],
        reason: 'gender_unknown',
        acceptable: true,
        accepted: false,
      },
    ]);
    expect(read).not.toHaveProperty('withheld');
  });

  it('a women finding that meets is taken out for Lina, and nothing is said withheld', () => {
    const met = judged([WOMEN], paris({ name: 'Zoé', club: 'paris', gender: 'woman' }));
    expect(compositionForReader(met, false)).toStrictEqual({
      verdict: 'meets',
      findings: [],
      rulesUnreadable: false,
    });
  });

  it('an accepted women finding is taken out for Lina; the verdict stays "accepted"', () => {
    const facts = paris();
    const accepted = compositionOf(
      [WOMEN],
      facts,
      [{ kind: 'women', status: 'missing', ...acceptanceKeysOf(WOMEN, facts) }],
      false,
    )!;
    expect(accepted.verdict).toBe('accepted');
    expect(compositionForReader(accepted, false)).toStrictEqual({
      verdict: 'accepted',
      findings: [],
      rulesUnreadable: false,
    });
  });

  it('a Club finding stays for Lina, beside the women finding she does not get', () => {
    const both = judged([CLUB_SAME, WOMEN]);
    const [clubSame] = both.findings;
    expect(clubSame?.kind).toBe('club_same');
    expect(compositionForReader(both, false)).toStrictEqual({
      verdict: 'breaks',
      findings: [clubSame],
      rulesUnreadable: false,
      withheld: true,
    });
  });

  it('a Club-only composition reaches Lina as it is; no composition stays none', () => {
    const club = judged([CLUB_SAME]);
    expect(compositionForReader(club, false)).toBe(club);
    expect(compositionForReader(null, false)).toBeNull();
  });
});

const wire = (id: string, composition: TeamComposition | null): TeamWire => ({
  id,
  tournamentId: 't',
  name: id,
  slug: id,
  size: 2,
  seed: null,
  color: null,
  logoUrl: null,
  members: [],
  unchecked: false,
  composition,
  outStatus: null,
});

describe('listForReader asks the contact question lazily (pass 1, the anti-goal)', () => {
  it('a Club-only Tournament never asks it', async () => {
    const question = vi.fn(async () => false);
    const wires = ['lyon', 'paris', 'nantes'].map((id) => wire(id, judged([CLUB_SAME])));
    expect(await listForReader(wires, question)).toStrictEqual(wires);
    expect(question).not.toHaveBeenCalled();
  });

  it('three teams under a women rule ask it once, and each wire is read for that reader', async () => {
    const question = vi.fn(async () => false);
    const wires = ['lyon', 'paris', 'nantes'].map((id) => wire(id, judged([WOMEN])));
    const read = await listForReader(wires, question);
    expect(question).toHaveBeenCalledTimes(1);
    expect(read.map((team) => team.composition)).toStrictEqual(
      wires.map(() => ({
        verdict: 'missing',
        findings: [],
        rulesUnreadable: false,
        withheld: true,
      })),
    );
  });

  it('an editor gets the list as it is', async () => {
    const wires = [wire('paris', judged([WOMEN])), wire('lyon', null)];
    expect(await listForReader(wires, async () => true)).toStrictEqual(wires);
  });
});
