import { asEventKind, type EventKind } from '@myclash/types';

/** The address of the settings on the Event's page: "Edit" in the Events list leads to it. */
export const SETTINGS_HASH = '#settings';

/** An Event as the club's own Event list sends it: the columns the settings read. */
export interface EventRow {
  id: string;
  slug: string;
  name: string;
  status: string;
  event_kind: string | null;
  start_date: string;
  end_date: string;
  city: string | null;
  country: string | null;
  timezone: string;
  public_landing_md: string | null;
  ai_spend_cap_eur: number | string | null;
  logo_url: string | null;
}

export interface SettingsForm {
  name: string;
  status: string;
  eventKind: EventKind;
  startDate: string;
  endDate: string;
  city: string;
  country: string | null;
  timezone: string;
  publicLandingMd: string;
  /** As typed: empty is "no cap". */
  aiSpendCapEur: string;
}

export function formOf(row: EventRow): SettingsForm {
  return {
    name: row.name,
    status: row.status,
    eventKind: asEventKind(row.event_kind),
    startDate: row.start_date,
    endDate: row.end_date,
    city: row.city ?? '',
    country: row.country,
    timezone: row.timezone,
    publicLandingMd: row.public_landing_md ?? '',
    aiSpendCapEur: String(row.ai_spend_cap_eur ?? ''),
  };
}

function wireValue(key: keyof SettingsForm, value: string | null): string | number | null {
  if (key !== 'aiSpendCapEur') return value === '' && key !== 'name' ? null : value;
  const cap = parseFloat(value ?? '');
  return Number.isNaN(cap) ? null : cap;
}

/**
 * What a Save sends: the edited fields alone. An Event starts and closes by itself, and another
 * organiser may save meanwhile: the whole form would put their values back to the ones read here.
 */
export function changesOf(row: EventRow, edits: Partial<SettingsForm>) {
  const stored = formOf(row);
  const changed = (Object.keys(edits) as Array<keyof SettingsForm>).filter(
    (key) => edits[key] !== stored[key],
  );
  return Object.fromEntries(changed.map((key) => [key, wireValue(key, edits[key] ?? null)]));
}
