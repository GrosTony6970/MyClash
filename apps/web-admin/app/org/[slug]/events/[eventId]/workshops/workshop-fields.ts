/**
 * What the Workshop form saves. Two people write a Workshop: the organiser here, the instructor from
 * their own page. So an edit sends only the fields changed since the form opened, whatever they are: an
 * untouched one, sent back from a list read ten minutes ago, wiped what the other wrote meanwhile. A
 * field that both changed: the last save wins.
 */

/** The boxes of the form, as they are typed. */
export interface WorkshopBoxes {
  title: string;
  category: string;
  level: string;
  weapon: string;
  language: string;
  /** '' for no limit. */
  capacity: number | '';
  durationMinutes: string | number;
  description: string;
  shortDescription: string;
  prerequisites: string;
  venueId: string;
  color: string;
  status: string;
  autoCheckIn: boolean;
  waitlistEnabled: boolean;
}

/** The boxes as the API takes them: trimmed, and an empty one as null, which clears the field. */
export function workshopFields(boxes: WorkshopBoxes) {
  const text = (box: string) => box.trim() || null;
  return {
    title: boxes.title.trim(),
    category: text(boxes.category),
    level: text(boxes.level),
    weapon: text(boxes.weapon),
    language: boxes.language,
    capacity: boxes.capacity === '' ? null : boxes.capacity,
    durationMinutes: boxes.durationMinutes ? Number(boxes.durationMinutes) : null,
    descriptionMd: text(boxes.description),
    shortDescription: text(boxes.shortDescription),
    prerequisites: text(boxes.prerequisites),
    venueId: boxes.venueId || null,
    color: boxes.color || null,
    status: boxes.status,
    autoCheckIn: boxes.autoCheckIn,
    waitlistEnabled: boxes.waitlistEnabled,
  };
}

export type WorkshopFields = ReturnType<typeof workshopFields>;

/** Only what changed between the fields as stored and the form as it is now. */
export function changedFields(
  stored: WorkshopFields,
  now: WorkshopFields,
): Partial<WorkshopFields> {
  return Object.fromEntries(
    Object.entries(now).filter(([key, value]) => value !== stored[key as keyof WorkshopFields]),
  );
}
