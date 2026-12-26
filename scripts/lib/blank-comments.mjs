/**
 * Blank out comments, preserving every newline.
 *
 * The line number is half of each finding, so a stripper that COLLAPSES a block
 * comment silently shifts every line after it — the first draft of
 * check-css-vars.mjs reported a real defect at :315 that lives at :329. Block
 * comments become the same number of newlines they occupied; line comments are
 * dropped only when the line has no `://`, so a URL in a template literal
 * survives.
 *
 * Comments must go at all because they discuss the syntax a scan looks for:
 * theme.css explains that `.shadow-sm` "never reads var(--shadow-sm)", and a
 * scanner that reads prose finds a variable nobody produces.
 */
export function blankComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .split('\n')
    .map((line) => (line.includes('://') ? line : line.replace(/\/\/.*$/, '')))
    .join('\n');
}
