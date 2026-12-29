/**
 * A `ranking_group_key` as a reader sees it: "longsword::women-u18" is "Longsword · Women u18", and
 * "minus-80-kg" is "−80 kg" (the ranker writes the sign as a word). The one owner, for the public
 * League page, the personal space and the platform console.
 */
export function leagueGroupName(key: string): string {
  return key
    .split('::')
    .map((part) =>
      part
        .replace(/(^|-)minus-(?=\d)/g, '$1−')
        .replace(/(^|-)plus-(?=\d)/g, '$1+')
        .replace(/-/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' · ');
}
