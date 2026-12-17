import { describe, expect, it } from 'vitest';
import { createTranslator, en, fr } from '@myclash/i18n';
import type { ApiFailure } from '@myclash/api-client';
import type { ArmouryRefusalCode, ArmouryWeapon } from '@myclash/types/armoury';
import {
  armouryCountWords,
  armouryFormOf,
  armouryIssueOf,
  armouryOfForm,
  armouryServerRefusal,
} from './armoury-form';

/**
 * The Armoury block's pure part (armoury plan, Task 2.4; rulings 1406, 1421, 1422): the rows as
 * typed, the list a Save sends, the "types, weapons" line, and every refusal in words, EN and FR.
 */
const tEn = createTranslator(en);
const tFr = createTranslator(fr);

describe('the rows and the list a Save sends', () => {
  it('opens a stored stock as rows, and no Armoury as off', () => {
    expect(armouryFormOf([{ name: 'Rapier', count: 2 }])).toEqual([{ name: 'Rapier', count: '2' }]);
    expect(armouryFormOf(null)).toBeNull();
  });

  it('sends null when off, trims the names, and keeps every row in its place', () => {
    expect(armouryOfForm(null)).toBeNull();
    expect(
      armouryOfForm([
        { name: ' Rapier ', count: '2' },
        { name: '  ', count: '' },
        { name: 'Sabre', count: '' },
      ]),
    ).toEqual([
      { name: 'Rapier', count: 2 },
      { name: '', count: Number.NaN },
      { name: 'Sabre', count: Number.NaN },
    ]);
  });

  it('turns an Armoury switched on and left blank into the empty list', () => {
    expect(armouryOfForm([{ name: '', count: '' }])).toEqual([]);
    expect(
      armouryOfForm([
        { name: '', count: '' },
        { name: ' ', count: '' },
      ]),
    ).toEqual([]);
  });

  it('names the row on screen: a blank row among others is refused by its own number', () => {
    const list = armouryOfForm([
      { name: 'Longsword', count: '4' },
      { name: '', count: '' },
      { name: 'longsword', count: '1' },
    ])!;
    expect(armouryIssueOf(list, tEn)).toBe('Weapon 2: a name has 1 to 60 characters.');
    const fixed = armouryOfForm([
      { name: 'Longsword', count: '4' },
      { name: 'Rapier', count: '2' },
      { name: 'longsword', count: '1' },
    ])!;
    expect(armouryIssueOf(fixed, tEn)).toBe('Weapon 3 is already in the Armoury.');
  });
});

describe('the line under the rows', () => {
  it('counts the rows with a name and a whole count, in both languages', () => {
    const rows = [
      { name: 'Longsword', count: '4' },
      { name: 'Rapier', count: '2' },
      { name: 'Sabre', count: '' },
    ];
    expect(armouryCountWords(rows, tEn)).toBe('2 types, 6 weapons');
    expect(armouryCountWords(rows, tFr)).toBe('2 types, 6 armes');
  });

  it('says one type and one weapon in the singular', () => {
    expect(armouryCountWords([{ name: 'Rapier', count: '1' }], tEn)).toBe('1 type, 1 weapon');
    expect(armouryCountWords([{ name: 'Rapier', count: '1' }], tFr)).toBe('1 type, 1 arme');
  });
});

describe('armouryIssueOf words every refusal, EN and FR', () => {
  const many = (n: number): ArmouryWeapon[] =>
    Array.from({ length: n }, (_, i) => ({ name: `Weapon ${i + 1}`, count: 1 }));
  const CASES: [ArmouryRefusalCode, ArmouryWeapon[], string, string][] = [
    [
      'armoury_empty',
      [],
      'Add at least one weapon, or switch the Armoury off.',
      "Ajoutez au moins une arme, ou désactivez l'armurerie.",
    ],
    [
      'armoury_too_many_types',
      many(21),
      'An Armoury holds 20 weapon types at most.',
      "Une armurerie compte 20 types d'armes au plus.",
    ],
    [
      'armoury_name',
      [{ name: '', count: 1 }],
      'Weapon 1: a name has 1 to 60 characters.',
      'Arme 1 : un nom compte de 1 à 60 caractères.',
    ],
    [
      'armoury_count',
      [
        { name: 'Rapier', count: 2 },
        { name: 'Sabre', count: Number.NaN },
      ],
      'Weapon 2: the count is a whole number from 1 to 99.',
      'Arme 2 : le nombre est un entier de 1 à 99.',
    ],
    [
      'armoury_duplicate',
      [
        { name: 'Rapier', count: 2 },
        { name: 'rapier', count: 1 },
      ],
      'Weapon 2 is already in the Armoury.',
      "L'arme 2 est déjà dans l'armurerie.",
    ],
  ];

  it.each(CASES)('%s', (_code, list, english, french) => {
    expect(armouryIssueOf(list, tEn)).toBe(english);
    expect(armouryIssueOf(list, tFr)).toBe(french);
  });

  it('says nothing of a list that fits', () => {
    expect(armouryIssueOf([{ name: 'Rapier', count: 2 }], tEn)).toBeNull();
  });
});

describe("the server's refusals", () => {
  const failure = (code: string, details: Record<string, unknown> | null = null): ApiFailure =>
    ({
      ok: false,
      kind: 'http',
      status: 400,
      detail: 'server English',
      code,
      details,
      validationErrors: null,
    }) as ApiFailure;

  it('words a name twice by its row, and an Armoury beside a weapon per seat', () => {
    expect(armouryServerRefusal(failure('armoury_duplicate', { index: 2 }), tEn)).toBe(
      'Weapon 3 is already in the Armoury.',
    );
    expect(armouryServerRefusal(failure('armoury_with_seat_weapons'), tFr)).toBe(
      "Ce tournoi a maintenant une arme par place. Retirez-la pour utiliser l'armurerie, ou désactivez l'armurerie.",
    );
  });

  it('answers nothing for another code, or a duplicate with no row', () => {
    expect(armouryServerRefusal(failure('seat_weapon_unknown'), tEn)).toBeNull();
    expect(armouryServerRefusal(failure('armoury_duplicate'), tEn)).toBeNull();
  });
});
