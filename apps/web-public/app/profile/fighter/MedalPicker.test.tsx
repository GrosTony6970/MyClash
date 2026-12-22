// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { button, closeProfile, press } from './fighter-profile-page.fixtures';
import {
  box,
  choose,
  dialog,
  found,
  formMedals,
  line,
  NUMBER,
  openList,
  openPage,
  proposalOf,
} from './medal-import.fixtures';

/** The list of medals found on HEMA Ratings: what a line says, what can be ticked, what is added. */

const NO_BRONZE_MATCH = 'The event lists no bronze match.';
const CHECK = 'Check this one';
const MAY_COUNT = 'May already count from MyClash';
const ALREADY = 'Already on your profile';

const addButton = () =>
  [...dialog()!.querySelectorAll('button')].find((b) => b.textContent!.startsWith('Add '))!;
const tick = (words: string) => act(() => box(words).click());
const nameOf = (input: HTMLInputElement) => input.labels![0]!.textContent!.replace(/\s+/g, ' ');
/** What a screen reader adds after the name of the box. */
const described = (input: HTMLInputElement) =>
  document.getElementById(input.getAttribute('aria-describedby')!)!.textContent;

afterEach(closeProfile);

describe('the medals found on HEMA Ratings', () => {
  it('adds the ticked ones to the form, and sends nothing', async () => {
    const { asked, saves } = await openList(
      proposalOf(),
      proposalOf({ key: '2|A', competition: 'Coupe d’Essai', rank: 3, sure: false }),
      proposalOf({ key: '3|A', competition: 'Tournoi Fictif', year: 2024, rank: 2 }),
    );
    expect(addButton().textContent).toBe('Add 2 medals');
    const before = asked.length;
    await press('Add 2 medals');
    expect(dialog()).toBeNull();
    expect(formMedals()).toEqual([
      ['Open de Test', '2025', '1', 'Longsword'],
      ['Tournoi Fictif', '2024', '2', 'Longsword'],
    ]);
    expect(asked.length).toBe(before);
    expect(saves).toEqual([]);
  });

  it('counts the ticks in the button, which is closed at none', async () => {
    await openList(proposalOf(), proposalOf({ key: '2|A', competition: 'Tournoi Fictif' }));
    tick('Tournoi Fictif');
    expect(addButton().textContent).toBe('Add 1 medal');
    tick('Open de Test');
    expect(addButton().textContent).toBe('Add 0 medals');
    expect(addButton().disabled).toBe(true);
    tick('Tournoi Fictif');
    expect(addButton().disabled).toBe(false);
  });

  it('has one heading for each year, in the order of the answer', async () => {
    await openList(
      proposalOf(),
      proposalOf({ key: '2|A' }),
      proposalOf({ key: '3|A', year: 2023 }),
    );
    expect([...dialog()!.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([
      '2025',
      '2023',
    ]);
    expect(dialog()!.querySelectorAll('li')).toHaveLength(3);
  });

  it('names each box by its medal, event, year and weapon, the medal in words', async () => {
    await openList(
      proposalOf(),
      proposalOf({ key: '2|A', competition: 'Coupe d’Essai', rank: 2, year: 2024 }),
      proposalOf({ key: '3|A', competition: 'Tournoi Fictif', rank: 3, weapon: 'Sabre' }),
    );
    expect(nameOf(box('Open de Test'))).toContain('Gold (1st) · Open de Test · 2025 · Longsword');
    expect(nameOf(box('Coupe'))).toContain('Silver (2nd) · Coupe d’Essai · 2024 · Longsword');
    expect(nameOf(box('Fictif'))).toContain('Bronze (3rd) · Tournoi Fictif · 2025 · Sabre');
  });

  it('shows the stage and the outcome as the page writes them', async () => {
    await openList(proposalOf({ stage: 'Final <1/1>', outcome: 'LOSS', rank: 2 }));
    expect(described(box('Open de Test'))).toBe('Final <1/1> — LOSS');
  });

  it('an unsure one starts not ticked and says why', async () => {
    await openList(
      proposalOf({ rank: 3, sure: false, stage: 'Semifinals', outcome: 'LOSS' }),
      proposalOf({ key: '2|A', competition: 'Coupe', rank: 3, sure: false, stage: 'Final' }),
      proposalOf({ key: '3|A', competition: 'Fictif', rank: 2, sure: false, outcome: 'LOSS' }),
    );
    expect(box('Open de Test').checked).toBe(false);
    expect(described(box('Open de Test'))).toBe(`Semifinals — LOSS. ${NO_BRONZE_MATCH}${CHECK}`);
    // A bronze read from a won "Final", and a silver: only that they must be checked.
    expect(described(box('Coupe'))).toBe(`Final — WIN${CHECK}`);
    expect(described(box('Fictif'))).toBe(`Gold Medal Match — LOSS${CHECK}`);
    tick('Open de Test');
    expect(addButton().textContent).toBe('Add 1 medal');
  });

  it('one that may count from MyClash starts not ticked and says so', async () => {
    await openList(proposalOf({ mayCountFromMyClash: true }));
    expect(box('Open de Test').checked).toBe(false);
    expect(box('Open de Test').disabled).toBe(false);
    expect(line('Open de Test').textContent).toContain(MAY_COUNT);
    expect(line('Open de Test').textContent).not.toContain(CHECK);
  });

  it('two equal medals and one equal row in the form: exactly one can be ticked', async () => {
    await openPage({
      profile: {
        hema_ratings_id: NUMBER,
        medals: [{ competition: 'open de test', year: 2025, rank: 1, weapon: 'Longsword' }],
      },
      look: found(proposalOf(), proposalOf({ key: '1|B', division: "Women's Steel Longsword" })),
    });
    await press('Look on HEMA Ratings');
    const boxes = [...dialog()!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((b) => [b.disabled, b.checked])).toEqual([
      [true, false],
      [false, true],
    ]);
    expect(boxes.map((b) => described(b)!.includes(ALREADY))).toEqual([true, false]);
    expect(addButton().textContent).toBe('Add 1 medal');
  });

  it('what was added is on the profile when the list opens again, before any save', async () => {
    await openList(proposalOf());
    await press('Add 1 medal');
    await press('Look on HEMA Ratings');
    expect(box('Open de Test').disabled).toBe(true);
    expect(line('Open de Test').textContent).toContain(ALREADY);
    expect(addButton().disabled).toBe(true);
  });

  it('one with no weapon: shows its Division, and is added with the weapon she picks', async () => {
    await openList(proposalOf({ weapon: null, division: 'Mixed Steel Dussack' }));
    const select = line('Open de Test').querySelector('select')!;
    expect(line('Open de Test').textContent).toContain('Mixed Steel Dussack');
    expect(box('Open de Test').disabled).toBe(true);
    expect(box('Open de Test').checked).toBe(false);
    choose(select, 'Sabre');
    expect(box('Open de Test').disabled).toBe(false);
    expect(box('Open de Test').checked).toBe(false);
    expect(nameOf(box('Open de Test'))).toContain('· 2025 · Sabre');
    tick('Open de Test');
    choose(select, '');
    expect(box('Open de Test').checked).toBe(false);
    expect(addButton().disabled).toBe(true);
    choose(select, 'Sabre');
    await press('Add 1 medal');
    expect(formMedals()).toEqual([['Open de Test', '2025', '1', 'Sabre']]);
  });

  it('"Already on your profile" follows the weapon she picks', async () => {
    await openPage({
      profile: {
        hema_ratings_id: NUMBER,
        medals: [{ competition: 'Open de Test', year: 2025, rank: 1, weapon: 'Sabre' }],
      },
      look: found(proposalOf({ weapon: null })),
    });
    await press('Look on HEMA Ratings');
    const select = line('Open de Test').querySelector('select')!;
    choose(select, 'Longsword');
    tick('Open de Test');
    expect(addButton().textContent).toBe('Add 1 medal');
    choose(select, 'Sabre');
    expect(line('Open de Test').textContent).toContain(ALREADY);
    expect(box('Open de Test').checked).toBe(false);
    expect(addButton().disabled).toBe(true);
  });

  it.each([
    ['en', 'Look on HEMA Ratings', 'Save your profile to keep them.'],
    ['fr', 'Regarder sur HEMA Ratings', 'Enregistrez votre profil pour les garder.'],
  ] as const)(
    '%s: a save is still needed, and no medal is called checked',
    async (locale, look, hint) => {
      await openPage({
        locale,
        profile: {
          hema_ratings_id: NUMBER,
          medals: [{ competition: 'Open de Test', year: 2025, rank: 1, weapon: 'Longsword' }],
        },
        // One line of each kind: on the profile, to check, may count, no weapon.
        look: found(
          proposalOf(),
          proposalOf({ key: '2|A', rank: 3, sure: false, outcome: 'LOSS' }),
          proposalOf({ key: '3|A', rank: 2, mayCountFromMyClash: true }),
          proposalOf({ key: '4|A', weapon: null }),
        ),
      });
      await press(look);
      const words = dialog()!.textContent!;
      expect(words).toContain(hint);
      // "Check this one" and « À vérifier » ask her to check: they are the opposite claim.
      expect(words).not.toMatch(/verified|official|confirmed|checked|vérifié|officiel|confirmé/i);
    },
  );

  it('Cancel adds nothing', async () => {
    await openList(proposalOf());
    await press('Cancel');
    expect(dialog()).toBeNull();
    expect(formMedals()).toEqual([]);
    expect(document.activeElement).toBe(button('Look on HEMA Ratings'));
  });

  it('says it in French', async () => {
    await openPage({
      locale: 'fr',
      look: found(
        proposalOf(),
        proposalOf({
          key: '2|A',
          competition: 'Coupe d’Essai',
          rank: 3,
          sure: false,
          stage: 'Semifinals',
          outcome: 'LOSS',
        }),
        proposalOf({ key: '3|A', competition: 'Tournoi Fictif', mayCountFromMyClash: true }),
      ),
    });
    await press('Regarder sur HEMA Ratings');
    expect(line('Coupe').textContent).toContain(
      "Semifinals — LOSS. L'événement n'indique aucun match pour le bronze.",
    );
    expect(line('Coupe').textContent).toContain('À vérifier');
    expect(line('Fictif').textContent).toContain('Compte peut-être déjà dans MyClash');
    tick('Coupe');
    expect(button('Ajouter 2 médailles')).toBeDefined();
    tick('Coupe');
    expect(button('Ajouter 1 médaille')).toBeDefined();
    tick('Open de Test');
    expect(button('Ajouter 0 médaille')!.disabled).toBe(true);
  });
});
