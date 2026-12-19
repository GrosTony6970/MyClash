/**
 * guide-address.ts — the public address of an organiser guide page, for Claude's "how do I…"
 * answers (design S2). The API does not read the guide's text: it lives in the marketing site
 * (`apps/web-marketing/src/content/guide/{en,fr}/<page>.md`), served at the apex domain, French
 * at the root and English under `/en`, with no trailing slash (`astro.config.mjs`,
 * `trailingSlash: 'never'`). A test pins every page named here to its two files.
 */

/** The guide pages the tools name. */
export const GUIDE_PAGES = ['formats', 'rulesets'] as const;
export type GuidePage = (typeof GUIDE_PAGES)[number];

/**
 * `{ guide: { en, fr } }` for a tool's answer to spread, or nothing with no `DOMAIN`: the tool
 * still answers, without the address.
 */
export function guideOf(
  domain: string | null,
  page: GuidePage,
): { guide?: { en: string; fr: string } } {
  if (!domain) return {};
  return {
    guide: { en: `https://${domain}/en/guide/${page}`, fr: `https://${domain}/guide/${page}` },
  };
}
