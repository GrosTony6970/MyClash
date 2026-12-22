/**
 * Country list + helpers for the event-creation wizard.
 *
 * The wizard stores ISO 3166-1 alpha-2 codes (FR, DE, US, …) in
 * `events.country`. We render localised country names via
 * `Intl.DisplayNames` so the i18n table stays empty — EN sees
 * "Germany", FR sees "Allemagne", both for the same DB value DE.
 *
 * The alpha-2 code list is hardcoded because Intl.supportedValuesOf
 * doesn't enumerate regions (only calendar/collation/currency/…).
 * It's a stable ISO list — additions are rare and trivial to apply.
 */

/** Codes that float to the top of the dropdown (operator's primary
 *  market). The user runs HEMA events out of France. */
export const PINNED_COUNTRIES: readonly string[] = ['FR'];

export interface CountryOption {
  code: string;
  name: string;
  pinned: boolean;
}

/** ISO 3166-1 alpha-2 codes for all currently assigned territories. */
const ISO_ALPHA_2: readonly string[] = [
  'AD',
  'AE',
  'AF',
  'AG',
  'AI',
  'AL',
  'AM',
  'AO',
  'AQ',
  'AR',
  'AS',
  'AT',
  'AU',
  'AW',
  'AX',
  'AZ',
  'BA',
  'BB',
  'BD',
  'BE',
  'BF',
  'BG',
  'BH',
  'BI',
  'BJ',
  'BL',
  'BM',
  'BN',
  'BO',
  'BQ',
  'BR',
  'BS',
  'BT',
  'BV',
  'BW',
  'BY',
  'BZ',
  'CA',
  'CC',
  'CD',
  'CF',
  'CG',
  'CH',
  'CI',
  'CK',
  'CL',
  'CM',
  'CN',
  'CO',
  'CR',
  'CU',
  'CV',
  'CW',
  'CX',
  'CY',
  'CZ',
  'DE',
  'DJ',
  'DK',
  'DM',
  'DO',
  'DZ',
  'EC',
  'EE',
  'EG',
  'EH',
  'ER',
  'ES',
  'ET',
  'FI',
  'FJ',
  'FK',
  'FM',
  'FO',
  'FR',
  'GA',
  'GB',
  'GD',
  'GE',
  'GF',
  'GG',
  'GH',
  'GI',
  'GL',
  'GM',
  'GN',
  'GP',
  'GQ',
  'GR',
  'GS',
  'GT',
  'GU',
  'GW',
  'GY',
  'HK',
  'HM',
  'HN',
  'HR',
  'HT',
  'HU',
  'ID',
  'IE',
  'IL',
  'IM',
  'IN',
  'IO',
  'IQ',
  'IR',
  'IS',
  'IT',
  'JE',
  'JM',
  'JO',
  'JP',
  'KE',
  'KG',
  'KH',
  'KI',
  'KM',
  'KN',
  'KP',
  'KR',
  'KW',
  'KY',
  'KZ',
  'LA',
  'LB',
  'LC',
  'LI',
  'LK',
  'LR',
  'LS',
  'LT',
  'LU',
  'LV',
  'LY',
  'MA',
  'MC',
  'MD',
  'ME',
  'MF',
  'MG',
  'MH',
  'MK',
  'ML',
  'MM',
  'MN',
  'MO',
  'MP',
  'MQ',
  'MR',
  'MS',
  'MT',
  'MU',
  'MV',
  'MW',
  'MX',
  'MY',
  'MZ',
  'NA',
  'NC',
  'NE',
  'NF',
  'NG',
  'NI',
  'NL',
  'NO',
  'NP',
  'NR',
  'NU',
  'NZ',
  'OM',
  'PA',
  'PE',
  'PF',
  'PG',
  'PH',
  'PK',
  'PL',
  'PM',
  'PN',
  'PR',
  'PS',
  'PT',
  'PW',
  'PY',
  'QA',
  'RE',
  'RO',
  'RS',
  'RU',
  'RW',
  'SA',
  'SB',
  'SC',
  'SD',
  'SE',
  'SG',
  'SH',
  'SI',
  'SJ',
  'SK',
  'SL',
  'SM',
  'SN',
  'SO',
  'SR',
  'SS',
  'ST',
  'SV',
  'SX',
  'SY',
  'SZ',
  'TC',
  'TD',
  'TF',
  'TG',
  'TH',
  'TJ',
  'TK',
  'TL',
  'TM',
  'TN',
  'TO',
  'TR',
  'TT',
  'TV',
  'TW',
  'TZ',
  'UA',
  'UG',
  'UM',
  'US',
  'UY',
  'UZ',
  'VA',
  'VC',
  'VE',
  'VG',
  'VI',
  'VN',
  'VU',
  'WF',
  'WS',
  'YE',
  'YT',
  'ZA',
  'ZM',
  'ZW',
];

const KNOWN_CODES = new Set(ISO_ALPHA_2);
const regionNamesCache = new Map<string, Intl.DisplayNames>();

/**
 * The name of a known code in `locale`. One formatter per locale: a directory of 200 Fighters asks
 * 200 times. `of()` answers a string for every code of the list; the `?? code` is its type's.
 */
function regionName(code: string, locale: string): string {
  let names = regionNamesCache.get(locale);
  if (!names) {
    names = new Intl.DisplayNames([locale], { type: 'region' });
    regionNamesCache.set(locale, names);
  }
  return names.of(code) ?? code;
}

const optionsCache = new Map<string, CountryOption[]>();

export function getCountryOptions(locale: string): CountryOption[] {
  const cached = optionsCache.get(locale);
  if (cached) return cached;
  const sorted = ISO_ALPHA_2.filter((code) => !PINNED_COUNTRIES.includes(code))
    .map((code) => ({ code, name: regionName(code, locale), pinned: false }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
  const pinned = PINNED_COUNTRIES.map((code) => ({
    code,
    name: regionName(code, locale),
    pinned: true,
  }));
  const result = [...pinned, ...sorted];
  optionsCache.set(locale, result);
  return result;
}

/**
 * The country's name in `locale`, or the code itself when it is not two letters of a country.
 * Never throws: `Intl.DisplayNames.of()` throws a RangeError on a malformed code, and one stored
 * `F` used to break every page that showed it.
 */
export function formatCountryName(code: string | null | undefined, locale: string): string | null {
  if (!code) return null;
  const upper = code.toUpperCase();
  return KNOWN_CODES.has(upper) ? regionName(upper, locale) : code;
}
