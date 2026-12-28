import { describe, expect, it } from 'vitest';
import { CSV_EXCEL_FR, CSV_STANDARD } from '@myclash/types';
import { workshopScheduleToCsv, type CsvWorkshop } from './workshop-schedule-csv';

const TZ = 'Europe/Paris'; // June = UTC+2

const workshops: CsvWorkshop[] = [
  {
    title: 'Longsword Basics',
    category: 'Longsword',
    level: 'beginner',
    capacity: 20,
    instructorNames: ['Rémi Arquefer'],
    sessions: [
      {
        startsAt: '2027-06-01T07:00:00.000Z', // 09:00 Paris
        endsAt: '2027-06-01T08:30:00.000Z', // 10:30 Paris
        venueId: 'v1',
        areaId: 'a2',
        venue: { name: 'Main Hall' },
        area: { name: 'Mat B' },
        confirmedCount: 8,
      },
    ],
  },
  {
    title: 'Jeux, de mains', // comma → must be quoted
    category: null,
    level: null,
    capacity: null,
    instructorNames: [],
    sessions: [
      {
        startsAt: '2027-06-01T06:00:00.000Z', // 08:00 Paris
        endsAt: null,
        venueId: 'v2',
        areaId: null,
        venue: { name: 'Annex' },
        area: null,
        confirmedCount: 3,
      },
    ],
  },
  {
    title: 'Unscheduled',
    category: null,
    level: null,
    capacity: null,
    instructorNames: [],
    sessions: [],
  },
];

describe('workshopScheduleToCsv', () => {
  const HEADERS = [
    'Jour',
    'Lieu',
    'Espace',
    'Début',
    'Fin',
    'Atelier',
    'Instructeur',
    'Catégorie',
    'Niveau',
    'Inscrits',
    'Capacité',
  ] as const;
  const REMOVED = { venue: 'Lieu supprimé', area: 'Espace supprimé', cancelled: 'Annulée' };
  const csv = workshopScheduleToCsv(workshops, TZ, HEADERS, REMOVED, CSV_STANDARD);
  const lines = csv.slice(1).replace(/\r\n$/, '').split('\r\n');

  it('starts with the byte-order mark and the given header, and excludes unscheduled workshops', () => {
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0]).toBe(
      'Jour,Lieu,Espace,Début,Fin,Atelier,Instructeur,Catégorie,Niveau,Inscrits,Capacité',
    );
    expect(lines).toHaveLength(3); // header + 2 scheduled
  });

  it('sorts by day, then venue, then start (Annex before Main Hall)', () => {
    expect(lines[1]).toBe('2027-06-01,Annex,,08:00,,"Jeux, de mains",,,,3,');
  });

  // "8/20" in one cell read as a date in French Excel (ruled 2026-10-15: two number columns).
  it('formats 24h times in the event tz, and the places booked and the capacity as two numbers', () => {
    expect(lines[2]).toBe(
      '2027-06-01,Main Hall,Mat B,09:00,10:30,Longsword Basics,Rémi Arquefer,Longsword,beginner,8,20',
    );
  });

  it('for French Excel, splits on ; and quotes the instructors cell, whose names it joins with ;', () => {
    const two = [{ ...workshops[0]!, instructorNames: ['Rémi Arquefer', 'Ana Roux'] }];
    const french = workshopScheduleToCsv(two, TZ, HEADERS, REMOVED, CSV_EXCEL_FR);
    expect(french.slice(1).split('\r\n')[1]).toBe(
      '2027-06-01;Main Hall;Mat B;09:00;10:30;Longsword Basics;"Rémi Arquefer; Ana Roux";Longsword;beginner;8;20',
    );
  });

  // A Workshop runs several sessions (ruling 515): the CSV read only the first.
  it('writes one row per placed session of a Workshop', () => {
    const sunday = {
      ...workshops[0]!.sessions[0]!,
      startsAt: '2027-06-02T12:00:00.000Z', // 14:00 Paris
      endsAt: '2027-06-02T13:30:00.000Z',
      confirmedCount: 5,
    };
    const twice = [{ ...workshops[0]!, sessions: [...workshops[0]!.sessions, sunday] }];
    const rows = workshopScheduleToCsv(twice, TZ, HEADERS, REMOVED, CSV_STANDARD)
      .slice(1)
      .replace(/\r\n$/, '')
      .split('\r\n')
      .slice(1);
    expect(rows).toEqual([
      '2027-06-01,Main Hall,Mat B,09:00,10:30,Longsword Basics,Rémi Arquefer,Longsword,beginner,8,20',
      '2027-06-02,Main Hall,Mat B,14:00,15:30,Longsword Basics,Rémi Arquefer,Longsword,beginner,5,20',
    ]);
  });

  // A session on the 1st at 07:00 with no venue yet had no row at all.
  it('writes a session with no venue, its venue cell empty, first of its day', () => {
    const homeless = {
      ...workshops[0]!,
      sessions: [
        { ...workshops[0]!.sessions[0]!, venueId: null, areaId: null, venue: null, area: null },
      ],
    };
    const rows = workshopScheduleToCsv([...workshops, homeless], TZ, HEADERS, REMOVED, CSV_STANDARD)
      .slice(1)
      .replace(/\r\n$/, '')
      .split('\r\n')
      .slice(1);
    expect(rows).toEqual([
      '2027-06-01,,,09:00,10:30,Longsword Basics,Rémi Arquefer,Longsword,beginner,8,20',
      ...lines.slice(1),
    ]);
  });

  // A deleted venue was written as its database id (ruled 2026-10-15: "Venue removed").
  it('writes a venue or an area deleted since in words, never its id', () => {
    const session = {
      ...workshops[0]!.sessions[0]!,
      ...{ venueId: 'v-gone', areaId: 'a-gone', venue: null, area: null },
    };
    const gone = [{ ...workshops[0]!, sessions: [session] }];
    const line = workshopScheduleToCsv(gone, TZ, HEADERS, REMOVED, CSV_STANDARD)
      .slice(1)
      .split('\r\n')[1];
    expect(line).toBe(
      '2027-06-01,Lieu supprimé,Espace supprimé,09:00,10:30,Longsword Basics,Rémi Arquefer,Longsword,beginner,8,20',
    );
  });

  it('marks a cancelled session in the reader’s word, its row kept (ruling 526)', () => {
    const session = { ...workshops[0]!.sessions[0]!, cancelled: true };
    const cancelled = [{ ...workshops[0]!, sessions: [session] }];
    const line = workshopScheduleToCsv(cancelled, TZ, HEADERS, REMOVED, CSV_STANDARD)
      .slice(1)
      .split('\r\n')[1];
    expect(line).toBe(
      '2027-06-01,Main Hall,Mat B,09:00,10:30,Longsword Basics (Annulée),Rémi Arquefer,Longsword,beginner,8,20',
    );
  });
});
