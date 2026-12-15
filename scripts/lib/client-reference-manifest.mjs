/**
 * The reader of Next's client-reference manifests (`page_client-reference-manifest.js`), for
 * the page-load bundle budget (`check-bundle-budgets.mjs`, which re-exports `entryJsFiles`).
 */

/**
 * The client chunks a route's client-reference manifest lists under one root
 * module's `entryJSFiles`: `layout` (the ROOT LAYOUT) or `global-error` (the
 * global error page). Every page of the app loads both on top of the shell.
 *
 * Takes the manifest's SOURCE TEXT, not parsed JSON: Next emits this file as a
 * JS assignment whose payload is sometimes an escaped string literal and
 * sometimes not, and the chunk paths read the same either way. Exported so the
 * shape is asserted in a test rather than discovered the next time Next renames
 * a field — the same reason `rootMainJsFiles` is.
 */
export function entryJsFiles(source, app, entry) {
  const start = source.indexOf('entryJSFiles');
  if (start === -1) return [];
  const key = `/apps/${app}/app/${entry}`;
  const at = source.indexOf(key, start);
  if (at === -1) return [];
  // The key's closing quote is escaped when the payload is a string literal.
  const value = source.slice(at + key.length).replace(/^\\?"\s*:\s*/u, '');
  const files = /^[rl][([]/u.test(value)
    ? compactEntry(source, value)
    : [source.slice(at, source.indexOf(']', at) + 1)];
  const chunks = files.flatMap((file) =>
    [...file.matchAll(/static\/chunks\/([\w.-]+\.js)/g)].map((match) => match[1]),
  );
  return [...new Set(chunks)];
}

/**
 * Next 16.5 writes the manifest compact: path prefixes (`const p0 = "/_next/static/chunks/"`), one
 * list of every file (`const s = [p0+"a.js", …]`), and each entry as `r(start, count, …)`, the
 * slices of `s` it names, or `l[i]`, a list shared by several entries. Read as text, never run: an
 * expression this reader does not know gives no file, and the budget then fails loudly.
 */
function compactEntry(source, value) {
  const files = compactFiles(source);
  const call = /^r\(([\d,\s]*)\)/u.exec(value);
  if (call) return sliceFiles(files, call[1]);
  const shared = /^l\[(\d+)\]/u.exec(value);
  if (!shared) return [];
  const element = compactShared(source)[Number(shared[1])] ?? '';
  const inner = /^r\(([\d,\s]*)\)$/u.exec(element.trim());
  return inner ? sliceFiles(files, inner[1]) : [];
}

function sliceFiles(files, args) {
  const numbers = args.split(',').map((n) => Number(n.trim()));
  const parts = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) {
    parts.push(...files.slice(numbers[i], numbers[i] + numbers[i + 1]));
  }
  return parts;
}

function compactFiles(source) {
  const prefixes = new Map(
    [...source.matchAll(/\b(p\d+) = "([^"]*)"/gu)].map((match) => [match[1], match[2]]),
  );
  const open = source.indexOf('const s = [');
  if (open === -1) return [];
  const body = source.slice(open + 'const s = ['.length, source.indexOf('];', open));
  return [...body.matchAll(/(?:(p\d+)\+)?"([^"]*)"/gu)].map(
    (match) => (match[1] ? (prefixes.get(match[1]) ?? '') : '') + match[2],
  );
}

/** The top-level elements of `const l = [ … ];`, as text. */
function compactShared(source) {
  const open = source.indexOf('const l = [');
  if (open === -1) return [];
  const elements = [];
  let depth = 0;
  let current = '';
  for (const char of source.slice(open + 'const l = ['.length)) {
    if (depth === 0 && (char === ',' || char === ']')) {
      elements.push(current);
      current = '';
      if (char === ']') break;
      continue;
    }
    if ('([{'.includes(char)) depth += 1;
    if (')]}'.includes(char)) depth -= 1;
    current += char;
  }
  return elements;
}
